/**
 * @fileoverview Exploration: now and then, show a lyric source nobody has voted on yet, so the
 * default order can change. Decided between plays, never during one.
 *
 * One coin per song and 14-day epoch, rolled on the song's first play and stored, so replaying a song
 * does not roll again. A candidate can be explored when the coin falls under its ε times the
 * listener's propensity (1 if they voted in the last 30 days, else 0.25), at most 5 songs a day, and
 * never on a pinned song. ε is 0.10, 0.05 or 0.01 by the top result's confidence; a candidate with a
 * richer sync type than the top result gets at least 0.10, rising to 0.50 as its own votes make it
 * look as good as the top result, so a better sync type is not buried under the votes the shown one
 * collects. The challenger is a random pick weighted towards higher priors among the candidates the
 * coin allows that match YouTube (unless the top result does not either, when YouTube's lyrics are
 * more likely the ones at fault), are as rich as the top result, have a similar line count and are
 * not settled yet: a candidate is settled once its votes make it clearly worse than the top result.
 * Once shown it is stored for the rest of the epoch. Providers still pending can be picked too; one
 * that is picked but arrives after the lyrics are shown is held over and shown from the start of the
 * next play, so slow providers are not explored less than fast ones.
 *
 * While a challenger shows, rank upgrades are off. An upvote makes it the listener's pin, a downvote
 * or "Switch back" returns to the top result, and the downvoted entry is never explored for them again.
 */

import { logCore, logError } from "@core/logger";
import { getTransientStorage, setExpiringStorage } from "@core/storage";
import type { Confidence } from "@modules/lyrics/ranking";

const EPOCH_MS = 14 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_VOTE_MS = 30 * DAY_MS;
const EPSILON: Record<Confidence, number> = { low: 0.1, medium: 0.05, high: 0.01 };
/** ε for a richer sync type than the top result: from no evidence for it to as good as the top. */
const RICHER_EPSILON = { min: 0.1, max: 0.5 };
/** Below this the top result's score counts as this, so a weak top does not make every richer one "as good". */
const RICHER_SCORE_FLOOR = 0.5;
const QUIET_LISTENER_PROPENSITY = 0.25;
const DAILY_CAP = 5;
/** Votes a candidate needs before its votes can settle it as worse than the top result. */
const MIN_SETTLING_VOTES = 5;
/** z for the score bounds: about 95% two-sided. */
const SCORE_BOUND_Z = 1.96;
const LINE_COUNT_TOLERANCE = 0.3;
const MAX_BLACKLIST = 500;

const LAST_VOTE_KEY = "blyricsExploreLastVoteAt";
/** One key per song, expiring with the epoch; the startup purge clears the expired ones. */
const songKey = (videoId: string) => `blyrics_explore:${videoId}:song`;
/** Where every song's state used to sit in one map, read and rewritten on every play. */
const LEGACY_SONGS_KEY = "blyricsExploreSongs";
const DAILY_KEY = "blyricsExploreDaily";
const BLACKLIST_KEY = "blyricsExploreBlacklist";
const SWITCH_BACKS_KEY = "blyricsExploreSwitchBacks";

interface HeldChallenger {
  fingerprint: string;
  /** The listener ended it (switch back, a vote); the song is not explored again this epoch. */
  dismissed?: boolean;
}

/** What exploration remembers about a song for one epoch. */
interface SongState {
  epoch: number;
  /** Uniform in [0, 1), rolled on the song's first play this epoch. */
  coin: number;
  held?: HeldChallenger;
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
  propensity: number;
  pinned: boolean;
  /** Today's explored songs are at the cap and this one is not among them. */
  capped: boolean;
  held: HeldChallenger | null;
  blacklist: Set<string>;
  /** Shadow mode: decide and log, and remember only the coin. */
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
  /** The effective number of votes behind the score, for its bounds; the raw count if unknown. */
  effectiveVotes: number;
  /** The vote-weighted score in [-1, 1]; 0 without votes. */
  effectiveScore: number;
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

/** Stores a song's state until its epoch ends. */
function saveSong(videoId: string, song: SongState): Promise<void> {
  return setExpiringStorage(songKey(videoId), song, (song.epoch + 1) * EPOCH_MS);
}

async function readSong(videoId: string): Promise<SongState | undefined> {
  return ((await getTransientStorage(songKey(videoId))) as SongState | null) ?? undefined;
}

let legacyDropped = false;

/** The old shared map is dropped rather than migrated: it only held coins, which are rolled again. */
function dropLegacySongs(): void {
  if (legacyDropped) return;
  legacyDropped = true;
  chrome.storage.local.remove(LEGACY_SONGS_KEY).catch(error => logError(error));
}

function validSong(song: SongState | undefined, epoch: number): song is SongState {
  return (
    !!song &&
    song.epoch === epoch &&
    typeof song.coin === "number" &&
    song.coin >= 0 &&
    song.coin < 1 &&
    (song.held === undefined || typeof song.held?.fingerprint === "string")
  );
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
  const [lastVoteAt, stored, daily, blacklist] = await Promise.all([
    readLocal<number>(LAST_VOTE_KEY, 0),
    readSong(videoId),
    readLocal<DailyLog>(DAILY_KEY, { day: today, videos: [] }),
    readLocal<Record<string, number>>(BLACKLIST_KEY, {}),
  ]);
  dropLegacySongs();
  let song = stored;
  if (!validSong(song, epoch)) {
    // Stored even in shadow mode, so the logged decisions stay the same across replays. Shadow mode
    // does not wait for the write, which would only hold up the lyrics.
    song = { epoch, coin: Math.random() };
    const saved = saveSong(videoId, song);
    if (!dryRun) await saved;
  }
  const exploredToday = daily.day === today && Array.isArray(daily.videos) ? daily.videos : [];
  return {
    videoId,
    epoch,
    coin: song.coin,
    propensity: now - lastVoteAt < RECENT_VOTE_MS ? 1 : QUIET_LISTENER_PROPENSITY,
    pinned,
    capped: exploredToday.length >= DAILY_CAP && !exploredToday.includes(videoId),
    held: song.held ?? null,
    blacklist: new Set(Object.keys(blacklist)),
    dryRun,
  };
}

// -- The challenger draw --------------------------

/** A random pick, weighted 1 + 2·prior so better sources come up more often but none is ruled out. */
function weightedPick(candidates: readonly ExploreCandidate[]): ExploreCandidate | null {
  const weights = candidates.map(candidate => {
    const prior = Number.isFinite(candidate.prior) ? Math.max(0, Math.min(1, candidate.prior)) : 0;
    return 1 + 2 * prior;
  });
  let roll = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (const [index, candidate] of candidates.entries()) {
    roll -= weights[index];
    if (roll < 0) return candidate;
  }
  return candidates.at(-1) ?? null;
}

// -- The decision --------------------------

/**
 * Bounds on a candidate's score in [-1, 1] from its votes: a Wilson interval on the share of
 * upvotes the score implies. Without votes nothing is known, so the bounds are the whole range.
 */
export function scoreBounds(score: number, votes: number): { lower: number; upper: number } {
  const n = Number.isFinite(votes) ? Math.max(0, votes) : 0;
  if (n === 0) return { lower: -1, upper: 1 };
  const p = ((Number.isFinite(score) ? Math.max(-1, Math.min(1, score)) : 0) + 1) / 2;
  const z2 = SCORE_BOUND_Z * SCORE_BOUND_Z;
  const centre = p + z2 / (2 * n);
  const margin = SCORE_BOUND_Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  const denominator = 1 + z2 / n;
  return { lower: (2 * (centre - margin)) / denominator - 1, upper: (2 * (centre + margin)) / denominator - 1 };
}

const scoreOf = (candidate: ExploreCandidate): number =>
  Number.isFinite(candidate.effectiveScore) ? candidate.effectiveScore : 0;

/** The candidate's votes make it clearly worse than the top result, so exploring it is over. */
function isSettled(top: ExploreCandidate, candidate: ExploreCandidate): boolean {
  if (!(candidate.voteCount >= MIN_SETTLING_VOTES)) return false;
  return scoreBounds(scoreOf(candidate), candidate.effectiveVotes).upper < scoreOf(top);
}

/** The ε a candidate is explored at against this top result. */
export function epsilonFor(top: ExploreCandidate & { confidence: Confidence }, candidate: ExploreCandidate): number {
  const base = EPSILON[top.confidence] ?? EPSILON.low;
  if (candidate.syncRank <= top.syncRank) return base;
  const lower = candidate.fingerprint === null ? -1 : scoreBounds(scoreOf(candidate), candidate.effectiveVotes).lower;
  const confidence = Math.max(0, Math.min(1, lower / Math.max(scoreOf(top), RICHER_SCORE_FLOOR)));
  return Math.max(base, RICHER_EPSILON.min + (RICHER_EPSILON.max - RICHER_EPSILON.min) * confidence);
}

/**
 * Whether this play could explore a candidate that has not answered yet. Those carry no votes, so
 * their ε is at most the low-confidence one.
 */
export function mayExplore(plan: ExplorationPlan): boolean {
  if (plan.pinned || plan.held?.dismissed) return false;
  return (
    plan.held !== null || (!plan.capped && plan.coin < Math.max(EPSILON.low, RICHER_EPSILON.min) * plan.propensity)
  );
}

function isEligible(plan: ExplorationPlan, top: ExploreCandidate, candidate: ExploreCandidate): boolean {
  if (candidate.id === top.id || candidate.hidden || candidate.downvoted) return false;
  if (candidate.syncRank < top.syncRank) return false;
  if (candidate.fingerprint === null) return true;
  if (isSettled(top, candidate)) return false;
  if (candidate.fingerprint === top.fingerprint) return false;
  if (candidate.mismatch > 0 && !(top.mismatch > 0)) return false;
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

  const eligible = candidates.filter(candidate => isEligible(plan, top, candidate));
  if (eligible.length === 0) return { kind: "none", reason: "no-challenger" };
  // A richer candidate can be explored at a higher ε than the rest, so each is checked on its own.
  const allowed = eligible.filter(candidate => plan.coin < epsilonFor(top, candidate) * plan.propensity);
  if (allowed.length === 0) return { kind: "none", reason: "coin" };
  if (plan.capped) return { kind: "none", reason: "cap" };

  const picked = weightedPick(allowed);
  if (!picked) return { kind: "none", reason: "no-challenger" };
  return picked.fingerprint === null ? { kind: "wait", id: picked.id } : { kind: "show", id: picked.id, held: false };
}

/** Whether a challenger that won the draw while pending can still be held over now that it answered. */
export function canHoldOver(plan: ExplorationPlan, top: ExploreCandidate, arrived: ExploreCandidate): boolean {
  return arrived.fingerprint !== null && isEligible(plan, top, arrived);
}

// -- Outcomes --------------------------

async function updateHeld(plan: ExplorationPlan, next: HeldChallenger): Promise<void> {
  plan.held = next;
  await saveSong(plan.videoId, { epoch: plan.epoch, coin: plan.coin, held: next });
}

function dismiss(plan: ExplorationPlan, fingerprint: string): Promise<void> {
  return updateHeld(plan, { fingerprint, dismissed: true });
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
  await updateHeld(plan, { fingerprint });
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
