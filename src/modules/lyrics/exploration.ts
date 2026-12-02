/**
 * @fileoverview Exploration: now and then, show a lyric source nobody has voted on yet, so the
 * default order can change. Decided between plays, never during one.
 *
 * One coin per song and 14-day epoch, rolled on the song's first play and stored, so replaying a song
 * does not roll again. A play explores when the coin falls under ε (0.10, 0.05 or 0.01 by the top
 * result's confidence) times the listener's propensity (1 if they voted in the last 30 days, else
 * 0.25), at most 5 songs a day, and never on a pinned song. The challenger is a random pick weighted
 * towards higher priors, among candidates that match YouTube, are as rich as the top result, have a
 * similar line count and fewer than 5 votes; once shown it is stored for the rest of the epoch.
 * Providers still pending can be picked too; one that is picked but arrives after the lyrics are shown
 * is held over and shown from the start of the next play, so slow providers are not explored less
 * than fast ones.
 *
 * While a challenger shows, rank upgrades are off. An upvote makes it the listener's pin, a downvote
 * or "Switch back" returns to the top result, and the downvoted entry is never explored for them again.
 */

import { logCore, logError } from "@core/logger";
import type { Confidence } from "@modules/lyrics/ranking";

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
const SONGS_KEY = "blyricsExploreSongs";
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

/** Stores a song's state, dropping songs from earlier epochs. */
async function saveSong(videoId: string, song: SongState): Promise<void> {
  const songs = await readLocal<Record<string, SongState>>(SONGS_KEY, {});
  const kept = Object.fromEntries(Object.entries(songs).filter(([, entry]) => entry?.epoch === song.epoch));
  kept[videoId] = song;
  await writeLocal(SONGS_KEY, kept);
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
  const [lastVoteAt, songs, daily, blacklist] = await Promise.all([
    readLocal<number>(LAST_VOTE_KEY, 0),
    readLocal<Record<string, SongState>>(SONGS_KEY, {}),
    readLocal<DailyLog>(DAILY_KEY, { day: today, videos: [] }),
    readLocal<Record<string, number>>(BLACKLIST_KEY, {}),
  ]);
  let song = songs[videoId];
  if (!validSong(song, epoch)) {
    // Stored even in shadow mode, so the logged decisions stay the same across replays.
    song = { epoch, coin: Math.random() };
    await saveSong(videoId, song);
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

  const picked = weightedPick(eligible);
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
