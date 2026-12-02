/**
 * @fileoverview Exploration: now and then, show a lyric source nobody has voted on yet, so the
 * default order can change. Decided between plays, never during one.
 *
 * One coin per listener, song and 14-day epoch, from a hash known before anything loads. A play
 * explores when the coin falls under ε (0.10, 0.05 or 0.01 by the top result's confidence) times the
 * listener's propensity (1 if they voted in the last 30 days, else 0.25), at most 5 songs a day, and
 * never on a pinned song. The challenger is drawn by Thompson sampling with the prior folded in,
 * seeded by the same hash, among candidates that match YouTube, are as rich as the top result, have a
 * similar line count and fewer than 5 votes. Providers still pending can win the draw too; one that
 * wins but arrives after the lyrics are shown is held over and shown from the start of the next play,
 * so slow providers are not explored less than fast ones.
 *
 * While a challenger shows, rank upgrades are off. An upvote makes it the listener's pin, a downvote
 * or "Switch back" returns to the top result, and the downvoted entry is never explored for them again.
 */

import { getStoredKeyId } from "@core/keyIdentity";
import { logCore, logError } from "@core/logger";
import { hashHex } from "@modules/lyrics/fingerprint";
import type { Confidence, VoteSplit } from "@modules/lyrics/ranking";

const EPOCH_MS = 14 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_VOTE_MS = 30 * DAY_MS;
const EPSILON: Record<Confidence, number> = { low: 0.1, medium: 0.05, high: 0.01 };
const QUIET_LISTENER_PROPENSITY = 0.25;
const DAILY_CAP = 5;
const MAX_CHALLENGER_VOTES = 5;
const LINE_COUNT_TOLERANCE = 0.3;
const MAX_BLACKLIST = 500;

const LAST_VOTE_KEY = "blyricsExploreLastVoteAt";
const HELD_KEY = "blyricsExploreHeld";
const DAILY_KEY = "blyricsExploreDaily";
const BLACKLIST_KEY = "blyricsExploreBlacklist";
const SWITCH_BACKS_KEY = "blyricsExploreSwitchBacks";
const INSTALL_SEED_KEY = "blyricsExploreSeed";

interface HeldChallenger {
  fingerprint: string;
  epoch: number;
  /** The listener ended it (switch back, a vote); the song is not explored again this epoch. */
  dismissed?: boolean;
}

interface DailyLog {
  day: number;
  videos: string[];
}

export interface ExplorationPlan {
  videoId: string;
  epoch: number;
  /** The coin, uniform in [0, 1). */
  coin: number;
  seed: number;
  propensity: number;
  pinned: boolean;
  /** Today's explored songs are at the cap and this one is not among them. */
  capped: boolean;
  held: HeldChallenger | null;
  blacklist: Set<string>;
  /** Shadow mode: decide and log, but remember nothing. */
  dryRun: boolean;
}

export interface ExploreCandidate {
  id: string;
  /** Null for a provider that has not answered yet. */
  fingerprint: string | null;
  prior: number;
  syncRank: number;
  lineCount: number | null;
  mismatch: number;
  hidden: boolean;
  downvoted: boolean;
  voteCount: number;
  effectiveScore: number;
  /** The scored split from the ranking; estimated from the score when missing. */
  votes: VoteSplit | null;
}

type ExploreDecision =
  | { kind: "none"; reason: "pinned" | "dismissed" | "coin" | "cap" | "no-challenger" }
  | { kind: "show"; id: string; held: boolean }
  | { kind: "wait"; id: string };

// -- Storage --------------------------

async function readLocal<T>(key: string, fallback: T): Promise<T> {
  try {
    const items = await chrome.storage.local.get(key);
    return (items[key] as T | undefined) ?? fallback;
  } catch (error) {
    logError(error);
    return fallback;
  }
}

async function writeLocal(key: string, value: unknown): Promise<void> {
  try {
    await chrome.storage.local.set({ [key]: value });
  } catch (error) {
    logError(error);
  }
}

/** Stands in for the key id of a listener who has none yet, so keyless listeners do not share one coin. */
async function installSeed(): Promise<string> {
  const stored = await readLocal<string>(INSTALL_SEED_KEY, "");
  if (stored) return stored;
  const seed = `install-${crypto.randomUUID()}`;
  await writeLocal(INSTALL_SEED_KEY, seed);
  return seed;
}

/** Remembers that the listener voted, which raises how often they are shown a challenger. */
export function noteListenerVoted(): void {
  void writeLocal(LAST_VOTE_KEY, Date.now());
}

const blacklistKey = (videoId: string, fingerprint: string) => `${videoId}:${fingerprint}`;

// -- The coin --------------------------

export async function planExploration(videoId: string, pinned: boolean, dryRun: boolean): Promise<ExplorationPlan> {
  const now = Date.now();
  const epoch = Math.floor(now / EPOCH_MS);
  const today = Math.floor(now / DAY_MS);
  const [keyId, lastVoteAt, heldMap, daily, blacklist] = await Promise.all([
    getStoredKeyId().catch(() => null),
    readLocal<number>(LAST_VOTE_KEY, 0),
    readLocal<Record<string, HeldChallenger>>(HELD_KEY, {}),
    readLocal<DailyLog>(DAILY_KEY, { day: today, videos: [] }),
    readLocal<Record<string, number>>(BLACKLIST_KEY, {}),
  ]);
  const hash = await hashHex(`${keyId ?? (await installSeed())}:${videoId}:${epoch}`);
  const exploredToday = daily.day === today ? daily.videos : [];
  const held = heldMap[videoId];
  return {
    videoId,
    epoch,
    coin: Number.parseInt(hash.slice(0, 8), 16) / 2 ** 32,
    seed: Number.parseInt(hash.slice(8, 16), 16),
    propensity: now - lastVoteAt < RECENT_VOTE_MS ? 1 : QUIET_LISTENER_PROPENSITY,
    pinned,
    capped: exploredToday.length >= DAILY_CAP && !exploredToday.includes(videoId),
    held: held && held.epoch === epoch ? held : null,
    blacklist: new Set(Object.keys(blacklist)),
    dryRun,
  };
}

// -- Thompson sampling --------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function normal(random: () => number): number {
  const u = Math.max(random(), Number.EPSILON);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

const MAX_GAMMA_TRIES = 1000;

/** Marsaglia and Tsang, for shapes of at least 1; NaN for anything else. */
function gamma(shape: number, random: () => number): number {
  if (!Number.isFinite(shape) || shape < 1) return Number.NaN;
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let tries = 0; tries < MAX_GAMMA_TRIES; tries++) {
    const x = normal(random);
    const v = (1 + c * x) ** 3;
    if (v <= 0) continue;
    const u = random();
    if (Math.log(Math.max(u, Number.EPSILON)) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
  return d;
}

/** A Beta draw, or NaN when either shape is unusable, which never wins a draw. */
function beta(a: number, b: number, random: () => number): number {
  const x = gamma(a, random);
  const y = gamma(b, random);
  return Number.isFinite(x) && Number.isFinite(y) && x + y > 0 ? x / (x + y) : Number.NaN;
}

/** Uses the ranking's split, or estimates it from the vote count and the score in [-1, 1]. */
function estimatedVotes(candidate: ExploreCandidate): VoteSplit {
  if (candidate.votes && Number.isFinite(candidate.votes.up) && Number.isFinite(candidate.votes.down)) {
    return { up: Math.max(0, candidate.votes.up), down: Math.max(0, candidate.votes.down) };
  }
  const count = Number.isFinite(candidate.voteCount) ? Math.max(0, candidate.voteCount) : 0;
  const score = Number.isFinite(candidate.effectiveScore) ? Math.max(-1, Math.min(1, candidate.effectiveScore)) : 0;
  const up = (count * (1 + score)) / 2;
  return { up, down: count - up };
}

// -- The decision --------------------------

/** Whether this play could still explore, before the top result's confidence is known. */
export function mayExplore(plan: ExplorationPlan): boolean {
  if (plan.pinned || plan.held?.dismissed) return false;
  return plan.held !== null || (!plan.capped && plan.coin < EPSILON.low * plan.propensity);
}

function isEligible(plan: ExplorationPlan, top: ExploreCandidate, candidate: ExploreCandidate): boolean {
  if (candidate.id === top.id || candidate.hidden || candidate.downvoted) return false;
  if (candidate.syncRank < top.syncRank || candidate.voteCount >= MAX_CHALLENGER_VOTES) return false;
  if (candidate.fingerprint === null) return true;
  if (candidate.fingerprint === top.fingerprint || candidate.mismatch > 0) return false;
  if (plan.blacklist.has(blacklistKey(plan.videoId, candidate.fingerprint))) return false;
  if (candidate.lineCount === null || top.lineCount === null) return true;
  return Math.abs(candidate.lineCount - top.lineCount) <= LINE_COUNT_TOLERANCE * top.lineCount;
}

/**
 * Settles exploration for a play when its first lyrics are about to show. `candidates` holds every
 * answered candidate and every provider still pending (with a null fingerprint), `top` the result
 * normal selection would show.
 */
export function decideExploration(
  plan: ExplorationPlan,
  top: ExploreCandidate & { confidence: Confidence },
  candidates: readonly ExploreCandidate[]
): ExploreDecision {
  if (plan.pinned) return { kind: "none", reason: "pinned" };

  const held = plan.held;
  if (held?.dismissed) return { kind: "none", reason: "dismissed" };
  if (held) {
    const heldCandidate = candidates.find(candidate => candidate.fingerprint === held.fingerprint);
    if (heldCandidate && isEligible(plan, top, heldCandidate))
      return { kind: "show", id: heldCandidate.id, held: true };
  }

  if (!(plan.coin < (EPSILON[top.confidence] ?? EPSILON.low) * plan.propensity))
    return { kind: "none", reason: "coin" };
  if (plan.capped) return { kind: "none", reason: "cap" };

  const eligible = candidates.filter(candidate => isEligible(plan, top, candidate));
  if (eligible.length === 0) return { kind: "none", reason: "no-challenger" };

  const random = mulberry32(plan.seed);
  let best: { candidate: ExploreCandidate; draw: number } | null = null;
  for (const candidate of [...eligible].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const { up, down } = estimatedVotes(candidate);
    const prior = Number.isFinite(candidate.prior) ? Math.max(0, Math.min(1, candidate.prior)) : 0;
    const draw = beta(1 + up + 2 * prior, 1 + down + 2 * (1 - prior), random);
    if (Number.isFinite(draw) && (!best || draw > best.draw)) best = { candidate, draw };
  }
  if (!best) return { kind: "none", reason: "no-challenger" };
  return best.candidate.fingerprint === null
    ? { kind: "wait", id: best.candidate.id }
    : { kind: "show", id: best.candidate.id, held: false };
}

/** Whether a challenger that won the draw while pending can still be held over now that it answered. */
export function canHoldOver(plan: ExplorationPlan, top: ExploreCandidate, arrived: ExploreCandidate): boolean {
  return arrived.fingerprint !== null && isEligible(plan, top, arrived);
}

// -- Outcomes --------------------------

async function updateHeld(plan: ExplorationPlan, next: HeldChallenger): Promise<void> {
  const heldMap = await readLocal<Record<string, HeldChallenger>>(HELD_KEY, {});
  const pruned = Object.fromEntries(Object.entries(heldMap).filter(([, entry]) => entry.epoch === plan.epoch));
  pruned[plan.videoId] = next;
  plan.held = next;
  await writeLocal(HELD_KEY, pruned);
}

function dismiss(plan: ExplorationPlan, fingerprint: string): Promise<void> {
  return updateHeld(plan, { fingerprint, epoch: plan.epoch, dismissed: true });
}

async function countExplored(videoId: string): Promise<void> {
  const today = Math.floor(Date.now() / DAY_MS);
  const daily = await readLocal<DailyLog>(DAILY_KEY, { day: today, videos: [] });
  const videos = daily.day === today ? daily.videos : [];
  if (!videos.includes(videoId)) await writeLocal(DAILY_KEY, { day: today, videos: [...videos, videoId] });
}

/** A challenger is showing, or will show from the next play: remember it for the rest of the epoch. */
export async function holdChallenger(plan: ExplorationPlan, fingerprint: string): Promise<void> {
  if (plan.dryRun) return;
  await updateHeld(plan, { fingerprint, epoch: plan.epoch });
  await countExplored(plan.videoId);
}

/** The listener upvoted the challenger, which becomes their pin; exploration for the song is over. */
export function adoptChallenger(plan: ExplorationPlan, fingerprint: string): void {
  if (!plan.dryRun) void dismiss(plan, fingerprint);
}

/** The listener downvoted the challenger: back to the top result, and never this entry again. */
export async function rejectChallenger(plan: ExplorationPlan, fingerprint: string): Promise<void> {
  if (plan.dryRun) return;
  await dismiss(plan, fingerprint);
  const blacklist = await readLocal<Record<string, number>>(BLACKLIST_KEY, {});
  blacklist[blacklistKey(plan.videoId, fingerprint)] = Date.now();
  const entries = Object.entries(blacklist).sort(([, a], [, b]) => b - a);
  await writeLocal(BLACKLIST_KEY, Object.fromEntries(entries.slice(0, MAX_BLACKLIST)));
}

/** "Switch back": the same return with no vote, kept locally as a weak signal. */
export async function switchBackFromChallenger(plan: ExplorationPlan, fingerprint: string): Promise<void> {
  logCore(`Exploration: switched back from ${fingerprint} on ${plan.videoId}`);
  if (plan.dryRun) return;
  await dismiss(plan, fingerprint);
  const count = await readLocal<number>(SWITCH_BACKS_KEY, 0);
  await writeLocal(SWITCH_BACKS_KEY, count + 1);
}
