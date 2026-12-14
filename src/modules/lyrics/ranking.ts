/**
 * @fileoverview The crowd ranking of a song's lyric sources: where it comes from and how a candidate
 * is scored against it.
 *
 * Unison ranks every voted fingerprint for a video and sends the result, together with the priors for
 * unvoted sources, in the lyrics stream (a shared stage from the Worker's copy, then a personal stage
 * carrying this listener's votes). When the stream carries none, it is fetched from Unison directly.
 * The last ranking per video is kept next to the lyric cache: fresh for an hour, usable for a week.
 * The bundled priors only stand in while no ranking has arrived at all.
 *
 * Only the client sees the lyric bodies, so it adds the YouTube penalty and the agreement bonus on top
 * of the server's rank. Order: proven first, then rank, then prior.
 */

import {
  RANKED_SELECTION_FLAG,
  RANKING_CACHE_TTL_MS,
  RANKING_FRESH_MS,
  type SyncType,
  UNISON_RANKINGS_URL,
} from "@constants";
import { getStoredKeyId } from "@core/keyIdentity";
import { fetchAsListener } from "@modules/unison/session";
import { logCore, warnUnison } from "@core/logger";
import { getTransientStorage, setTransientStorage } from "@core/storage";
import { syncTypeOf } from "@modules/lyrics/providerPin";
import type { LyricSourceKey } from "@modules/lyrics/providers/shared";

// -- Contract shapes --------------------------

export type Confidence = "low" | "medium" | "high";

interface RankingEntry {
  fingerprint: string;
  providers: string[];
  syncType: SyncType;
  lineCount: number;
  rank: number;
  voteScore: number;
  effectiveScore: number;
  voteCount: number;
  /**
   * The effective number of votes behind effectiveScore, (Σw)² / Σw² over the reputation weights;
   * what the server's vote term uses. Missing from rankings cached before Unison sent it.
   */
  effectiveVotes?: number;
  /** Scored counts behind effectiveScore. Missing from rankings cached before Unison sent them. */
  upvotes?: number;
  downvotes?: number;
  confidence: Confidence;
  proven: boolean;
  hidden: boolean;
  userVote?: 1 | -1 | null;
}

interface RankingUnison {
  id: number;
  syncType: SyncType;
  rank: number;
  voteScore: number;
  effectiveScore: number;
  voteCount: number;
  effectiveVotes?: number;
  upvotes?: number;
  downvotes?: number;
  confidence: Confidence;
  proven: boolean;
  sealed: boolean;
}

interface RankingPayload {
  schema: 1;
  videoId: string;
  version: number;
  priorsVersion: number;
  priors: Record<string, number>;
  w: number;
  voting: boolean;
  entries: RankingEntry[];
  unison: RankingUnison | null;
}

type RankingStreamEvent =
  | { stage: "shared" | "personal"; ranking: RankingPayload }
  | { stage: "personal"; error: true };

// -- Priors --------------------------

/** Today's default order, which seeds the server's priors. Kept verbatim from the contract. */
const PRIOR_ORDER = [
  "bLyrics-richsynced",
  "unison-richsynced",
  "spicy-richsynced",
  "binimum-richsynced",
  "unison-wordsynced",
  "portato-richsynced",
  "bLyrics-synced",
  "unison-synced",
  "spicy-synced",
  "yt-captions",
  "binimum-synced",
  "lrclib-synced",
  "legato-synced",
  "yt-lyrics",
  "unison-plain",
  "lrclib-plain",
] as const;

const BUNDLED_PRIORS: Readonly<Record<string, number>> = Object.fromEntries(
  PRIOR_ORDER.map((key, index) => [key, 1 - index / (PRIOR_ORDER.length - 1)])
);

export function priorOf(ranking: RankingPayload | null, key: string): number {
  return ranking?.priors[key] ?? BUNDLED_PRIORS[key] ?? 0;
}

/** Keys in prior order, best first; the order prefetching walks. */
export function keysByPrior(ranking: RankingPayload | null, keys: readonly LyricSourceKey[]): LyricSourceKey[] {
  return [...keys].sort((a, b) => priorOf(ranking, b) - priorOf(ranking, a));
}

// -- Scoring --------------------------

const YT_PENALTY = 1.2;
const AGREEMENT_BONUS = 0.2;

const UNISON_KEY_BY_SYNC: Record<SyncType, LyricSourceKey> = {
  syllable: "unison-richsynced",
  word: "unison-wordsynced",
  line: "unison-synced",
  unsynced: "unison-plain",
};

interface CandidateFacts {
  key: LyricSourceKey;
  fingerprint: string | null;
  /** The Unison lyric's id, for Unison keys. */
  unisonId: number | null;
  /** The listener's own vote on a Unison lyric, which the lyric data carries rather than the ranking. */
  unisonVote: 1 | -1 | null;
  /** The YouTube mismatch weight (0 to 1); 0 when YouTube has no lyrics or they are not known yet. */
  youtubeMismatch: number;
  /** It agrees with most of the other sources. */
  agrees: boolean;
}

export interface CandidateScore {
  /** 1 proven, 0 normal, -1 downvoted by this listener. Pins sit above, at 2, set by the caller. */
  tier: number;
  rank: number;
  prior: number;
  mismatch: number;
  hidden: boolean;
  confidence: Confidence;
  voteCount: number;
  /** The effective number of votes behind the score; the raw count when the ranking lacks it. */
  effectiveVotes: number;
  effectiveScore: number;
  /** Has this listener downvoted it. */
  downvoted: boolean;
}

/**
 * Unison keys entries by fingerprint and sync type, so one fingerprint can be listed under a sync type
 * someone else claimed for it. Only the entry for the sync type the source really serves is ours.
 */
export function findEntry(
  ranking: RankingPayload | null,
  fingerprint: string | null,
  syncType: SyncType
): RankingEntry | null {
  if (!ranking || !fingerprint) return null;
  return ranking.entries.find(entry => entry.fingerprint === fingerprint && entry.syncType === syncType) ?? null;
}

function unisonFor(ranking: RankingPayload | null, facts: CandidateFacts): RankingUnison | null {
  const unison = ranking?.unison;
  return unison && facts.unisonId !== null && unison.id === facts.unisonId ? unison : null;
}

export function scoreCandidate(ranking: RankingPayload | null, facts: CandidateFacts): CandidateScore {
  const prior = priorOf(ranking, facts.key);
  const mismatch = facts.key === "yt-lyrics" ? 0 : facts.youtubeMismatch;
  const unison = unisonFor(ranking, facts);
  const entry = unison ? null : findEntry(ranking, facts.fingerprint, syncTypeOf(facts.key));

  let base = prior;
  let proven = false;
  let confidence: Confidence = "low";
  let voteCount = 0;
  let effectiveVotes = 0;
  let effectiveScore = 0;
  let downvoted = facts.unisonVote === -1;
  if (unison) {
    base = unison.rank;
    ({ proven, confidence, voteCount, effectiveScore } = unison);
    effectiveVotes = unison.effectiveVotes ?? voteCount;
  } else if (entry) {
    // The server's rank uses the best prior among the providers it has seen; this one may be new.
    base = Math.max(entry.rank, prior + entry.voteScore);
    ({ proven, confidence, voteCount, effectiveScore } = entry);
    effectiveVotes = entry.effectiveVotes ?? voteCount;
    downvoted = entry.userVote === -1;
  }

  return {
    tier: downvoted ? -1 : proven ? 1 : 0,
    rank: base - YT_PENALTY * mismatch + (facts.agrees ? AGREEMENT_BONUS : 0),
    prior,
    mismatch,
    hidden: entry?.hidden ?? false,
    confidence,
    voteCount,
    effectiveVotes,
    effectiveScore,
    downvoted,
  };
}

interface UpperBound {
  tier: number;
  rank: number;
  prior: number;
  /** The bound comes from votes rather than the prior, so the provider is worth waiting for. */
  voted: boolean;
}

/** The best a provider that has not answered yet could score, from what it has served for the video. */
export function upperBoundFor(ranking: RankingPayload | null, key: LyricSourceKey): UpperBound {
  const prior = priorOf(ranking, key);
  const bound: UpperBound = { tier: 0, rank: prior, prior, voted: false };
  const raise = (rank: number, proven: boolean) => {
    if (proven) bound.tier = 1;
    if (rank > bound.rank) {
      bound.rank = rank;
      bound.voted = true;
    }
    if (proven) bound.voted = true;
  };
  for (const entry of ranking?.entries ?? []) {
    if (entry.hidden || !entry.providers.includes(key)) continue;
    raise(Math.max(entry.rank, prior + entry.voteScore), entry.proven);
  }
  const unison = ranking?.unison;
  if (unison && UNISON_KEY_BY_SYNC[unison.syncType] === key) raise(unison.rank, unison.proven);
  return bound;
}

// -- Listener votes --------------------------

/** A vote this listener cast on the lyrics on screen, from the footer card or the dock. */
interface ListenerVote {
  videoId: string;
  providerKey: string | null;
  /** Null for a Unison lyric, which is voted on by id. */
  fingerprint: string | null;
  vote: 1 | -1 | null;
}

const voteListeners = new Set<(vote: ListenerVote) => void>();

export function onListenerVote(listener: (vote: ListenerVote) => void): () => void {
  voteListeners.add(listener);
  return () => voteListeners.delete(listener);
}

export function notifyListenerVote(vote: ListenerVote): void {
  for (const listener of voteListeners) {
    try {
      listener(vote);
    } catch (err) {
      warnUnison("a vote listener failed", err);
    }
  }
}

// -- Flag --------------------------

let rankedSelection = false;
let flagLoaded: Promise<void> | null = null;

export function initRankedSelectionFlag(): Promise<void> {
  if (flagLoaded) return flagLoaded;
  chrome.storage.onChanged.addListener((changes, area) => {
    const identity = changes.userIdentity;
    if (area === "local" && identity) {
      const before = isRecord(identity.oldValue) ? identity.oldValue.keyId : null;
      const after = isRecord(identity.newValue) ? identity.newValue.keyId : null;
      // A first vote can create the first identity. Keep that vote in flight.
      if (before && before !== after) changeListener();
    }
    if (area === "sync" && changes[RANKED_SELECTION_FLAG]) {
      rankedSelection = changes[RANKED_SELECTION_FLAG].newValue === true;
    }
  });
  flagLoaded = chrome.storage.sync.get({ [RANKED_SELECTION_FLAG]: false }).then(
    items => {
      rankedSelection = items[RANKED_SELECTION_FLAG] === true;
    },
    err => warnUnison("could not read the ranked selection flag", err)
  );
  return flagLoaded;
}

/** Whether ranked selection is live. Waits for the stored flag, so the first play after a page load reads it too. */
export async function readRankedSelectionFlag(): Promise<boolean> {
  await initRankedSelectionFlag();
  return rankedSelection;
}

// -- Store --------------------------

const RANKING_CACHE_VERSION = 2;
const VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;
const FINGERPRINT = /^blf1:[0-9a-f]{64}$/;

interface HeldRanking {
  payload: RankingPayload;
  keyId: string | null;
  savedAt: number;
  /** When the request that produced it was made; a vote cast later is newer than its `userVote`. */
  requestedAt: number;
}

interface CachedRanking extends HeldRanking {
  version: number;
}

type RankingListener = (videoId: string, ranking: RankingPayload | null) => void;

const held = new Map<string, HeldRanking>();
const MAX_HELD = 50;
const listeners = new Set<RankingListener>();
interface StreamState {
  startedAt: number;
  listener: number;
  /** It delivered a ranking of any stage, or reported that it could not. */
  answered: boolean;
}

/** Videos whose stream is open. */
const streams = new Map<string, StreamState>();
/** When a stream last opened for a video, so a play does not ask Unison for what its stream just brought. */
const lastStreamAt = new Map<string, number>();
const directFetches = new Map<string, Promise<void>>();

let listenerVersion = 0;
const identityListeners = new Set<() => void>();

export function rankingListenerVersion(): number {
  return listenerVersion;
}

export function onRankingIdentityChanged(listener: () => void): void {
  identityListeners.add(listener);
}

function changeListener(): void {
  listenerVersion++;
  const videos = [...held.keys()];
  held.clear();
  lastStreamAt.clear();
  directFetches.clear();
  failedLookups.clear();
  for (const listener of identityListeners) listener();
  for (const videoId of videos) notifyRanking(videoId, null);
}

function usableRanking(videoId: string): HeldRanking | undefined {
  const current = held.get(videoId);
  if (!current || Date.now() - current.savedAt < RANKING_CACHE_TTL_MS) return current;
  held.delete(videoId);
  return undefined;
}

export function onRankingChanged(listener: RankingListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const cacheKey = (videoId: string) => `blyrics_${videoId}_ranking`;

// Everything downstream does arithmetic on these fields, so a payload is taken whole or not at all.
const SYNC_TYPES: ReadonlySet<unknown> = new Set(["syllable", "word", "line", "unsynced"]);
const CONFIDENCES: ReadonlySet<unknown> = new Set(["low", "medium", "high"]);

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isCount = (value: unknown): boolean => isFiniteNumber(value) && value >= 0;
const isOptionalCount = (value: unknown): boolean => value === undefined || isCount(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function hasScore(value: Record<string, unknown>): boolean {
  return (
    isFiniteNumber(value.rank) &&
    isFiniteNumber(value.voteScore) &&
    isFiniteNumber(value.effectiveScore) &&
    isCount(value.voteCount) &&
    isOptionalCount(value.effectiveVotes) &&
    isOptionalCount(value.upvotes) &&
    isOptionalCount(value.downvotes) &&
    CONFIDENCES.has(value.confidence) &&
    typeof value.proven === "boolean" &&
    SYNC_TYPES.has(value.syncType)
  );
}

function isRankingEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.fingerprint === "string" &&
    FINGERPRINT.test(value.fingerprint) &&
    Array.isArray(value.providers) &&
    value.providers.every(provider => typeof provider === "string") &&
    isCount(value.lineCount) &&
    typeof value.hidden === "boolean" &&
    (value.userVote === undefined || value.userVote === null || value.userVote === 1 || value.userVote === -1) &&
    hasScore(value)
  );
}

function isRankingUnison(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) && isFiniteNumber(value.id) && typeof value.sealed === "boolean" && hasScore(value))
  );
}

function isRankingPayload(value: unknown, videoId: string): value is RankingPayload {
  if (!isRecord(value)) return false;
  return (
    value.schema === 1 &&
    value.videoId === videoId &&
    isFiniteNumber(value.version) &&
    isFiniteNumber(value.priorsVersion) &&
    isFiniteNumber(value.w) &&
    typeof value.voting === "boolean" &&
    isRecord(value.priors) &&
    Object.values(value.priors).every(isFiniteNumber) &&
    Array.isArray(value.entries) &&
    value.entries.every(isRankingEntry) &&
    isRankingUnison(value.unison)
  );
}

async function readCached(videoId: string): Promise<HeldRanking | null> {
  const raw = await getTransientStorage(cacheKey(videoId));
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as CachedRanking;
    if (parsed?.version !== RANKING_CACHE_VERSION || !isRankingPayload(parsed.payload, videoId)) return null;
    if (!isFiniteNumber(parsed.savedAt) || Date.now() - parsed.savedAt >= RANKING_CACHE_TTL_MS) return null;
    if (parsed.keyId !== null && parsed.keyId !== (await getStoredKeyId())) return null;
    if (!parsed.keyId && parsed.payload.entries.some(entry => entry.userVote !== undefined)) return null;
    return {
      payload: parsed.payload,
      keyId: parsed.keyId,
      savedAt: parsed.savedAt,
      requestedAt: isFiniteNumber(parsed.requestedAt) ? parsed.requestedAt : parsed.savedAt,
    };
  } catch (err) {
    warnUnison("ignoring an unreadable cached ranking", videoId, err);
    return null;
  }
}

function hold(videoId: string, entry: HeldRanking): void {
  held.delete(videoId);
  held.set(videoId, entry);
  if (held.size > MAX_HELD) {
    const oldest = held.keys().next().value;
    if (oldest !== undefined) held.delete(oldest);
  }
}

/**
 * Whether a ranking says how this listener voted. Unison adds `userVote` to every entry only when it
 * knows who is asking; a ranking with no entries has nothing to say either way.
 */
function carriesUserVotes(payload: RankingPayload): boolean {
  return payload.entries.length === 0 || payload.entries.some(entry => entry.userVote !== undefined);
}

function isNewer(
  incoming: RankingPayload,
  personalRequestedAt: number | null,
  current: HeldRanking | undefined
): boolean {
  if (!current) return true;
  // A late stream can predate a vote even when its version is higher. A newer personal lookup
  // can also carry a lower version after a counter reset.
  if (personalRequestedAt !== null) return !current.keyId || personalRequestedAt >= current.requestedAt;
  if (incoming.version > current.payload.version) return true;
  return incoming.version < current.payload.version && Date.now() - current.savedAt >= RANKING_FRESH_MS;
}

function notifyRanking(videoId: string, payload: RankingPayload | null): void {
  for (const listener of listeners) {
    try {
      listener(videoId, payload);
    } catch (err) {
      warnUnison("a ranking listener failed", err);
    }
  }
}

// Shared scores are fresh information about the crowd only. Keep the original vote timestamp
// so they cannot acknowledge a vote made while a personal request was in flight.
function withKnownVotes(payload: RankingPayload, previous?: RankingPayload): RankingPayload {
  const key = (entry: RankingEntry) => entry.fingerprint + ":" + entry.syncType;
  const votes = new Map(previous?.entries.map(entry => [key(entry), entry.userVote]));
  const entries = payload.entries.map(entry => ({ ...entry, userVote: votes.get(key(entry)) }));
  return { ...payload, entries };
}

async function applyRanking(
  videoId: string,
  payload: RankingPayload,
  personal: boolean,
  requestedAt: number,
  listener: number
): Promise<void> {
  if (listener !== listenerVersion) return;
  const keyId = personal && carriesUserVotes(payload) ? await getStoredKeyId().catch(() => null) : null;
  await loadRanking(videoId);
  if (listener !== listenerVersion) return;
  const current = usableRanking(videoId);
  if (!isNewer(payload, keyId ? requestedAt : null, current)) return;
  const entry: HeldRanking = {
    payload: keyId ? payload : withKnownVotes(payload, current?.payload),
    keyId: keyId ?? current?.keyId ?? null,
    savedAt: Date.now(),
    requestedAt: keyId ? requestedAt : (current?.requestedAt ?? 0),
  };
  hold(videoId, entry);
  const cached: CachedRanking = { version: RANKING_CACHE_VERSION, ...entry };
  notifyRanking(videoId, entry.payload);
  await setTransientStorage(cacheKey(videoId), JSON.stringify(cached), RANKING_CACHE_TTL_MS);
}

/** When the request behind the video's held ranking was made, or null when none is held. */
export function rankingRequestedAt(videoId: string): number | null {
  return usableRanking(videoId)?.requestedAt ?? null;
}

/** The ranking held in memory for a video, without touching storage. */
export function currentRanking(videoId: string): RankingPayload | null {
  return usableRanking(videoId)?.payload ?? null;
}

/** The ranking for a video from memory or the local cache, or null when neither has a usable one. */
export async function loadRanking(videoId: string): Promise<RankingPayload | null> {
  const inMemory = usableRanking(videoId);
  if (inMemory) return inMemory.payload;
  const listener = listenerVersion;
  const cached = await readCached(videoId);
  if (listener !== listenerVersion || !cached || usableRanking(videoId)) return currentRanking(videoId);
  hold(videoId, cached);
  return cached.payload;
}

function isFresh(videoId: string): boolean {
  const entry = usableRanking(videoId);
  return !!entry && Date.now() - entry.savedAt < RANKING_FRESH_MS;
}

// -- Stream --------------------------

export function beginRankingStream(videoId: string, listener = listenerVersion): void {
  if (streams.has(videoId)) return;
  const now = Date.now();
  streams.set(videoId, { listener, startedAt: now, answered: false });
  lastStreamAt.delete(videoId);
  lastStreamAt.set(videoId, now);
  if (lastStreamAt.size > MAX_HELD) {
    const oldest = lastStreamAt.keys().next().value;
    if (oldest !== undefined) lastStreamAt.delete(oldest);
  }
}

/**
 * When the stream closes without having said anything about the ranking (a Worker that does not send
 * one, or a stream that failed), Unison is asked directly, unless the song was left.
 */
export function endRankingStream(videoId: string, aborted: boolean): void {
  const state = streams.get(videoId);
  streams.delete(videoId);
  if (state && (!state.answered || state.listener !== listenerVersion) && !aborted) void fetchRanking(videoId);
}

export function handleRankingStreamEvent(videoId: string, event: RankingStreamEvent): void {
  if (!isRecord(event)) return;
  const state = streams.get(videoId);
  if (!state || state.listener !== listenerVersion) return;
  if ("error" in event) {
    state.answered = true;
    logCore("The lyrics stream could not fetch a ranking; asking Unison directly");
    void fetchRanking(videoId);
    return;
  }
  if ((event.stage !== "personal" && event.stage !== "shared") || !isRankingPayload(event.ranking, videoId)) {
    state.answered = false;
    return;
  }
  state.answered = true;
  void applyRanking(videoId, event.ranking, event.stage === "personal", state.startedAt, state.listener);
}

// -- Direct lookup --------------------------

/** A video whose lookup failed is not asked about again for this long. */
const FAILED_LOOKUP_TTL_MS = 10 * 60 * 1000;
/** After Unison refuses or errors, every lookup waits, doubling from the first step up to the cap. */
const BACKOFF_FIRST_MS = 30 * 1000;
const BACKOFF_MAX_MS = 30 * 60 * 1000;

/** Videos whose last lookup failed, and when. */
const failedLookups = new Map<string, number>();
let backoffUntil = 0;
let backoffStep = 0;

class RankingLookupError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null
  ) {
    super(`ranking lookup returned ${status}`);
  }
}

/** Retry-After in milliseconds, from either delta-seconds or an HTTP date. */
function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

function noteLookupFailed(videoId: string, err: unknown): void {
  failedLookups.delete(videoId);
  failedLookups.set(videoId, Date.now());
  if (failedLookups.size > MAX_HELD) {
    const oldest = failedLookups.keys().next().value;
    if (oldest !== undefined) failedLookups.delete(oldest);
  }
  if (!(err instanceof RankingLookupError)) return;
  const { status, retryAfterMs } = err;
  if (status !== 404 && status !== 429 && status < 500) return;
  const step = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** backoffStep);
  backoffStep++;
  const wait = retryAfterMs ?? step;
  // An overlapping failure with a shorter delay must not undo the server's Retry-After.
  backoffUntil = Math.max(backoffUntil, Date.now() + wait);
  warnUnison(`ranking lookups paused for ${Math.round(wait / 1000)} s after a ${status}`);
}

function noteLookupSucceeded(videoId: string): void {
  failedLookups.delete(videoId);
  backoffStep = 0;
}

function lookupBlocked(videoId: string, fresh: boolean): boolean {
  if (Date.now() < backoffUntil) return true;
  const failedAt = failedLookups.get(videoId);
  return !fresh && failedAt !== undefined && Date.now() - failedAt < FAILED_LOOKUP_TTL_MS;
}

/** Asked with the listener's Unison session, the answer carries their `userVote`; without one it is shared. */
async function fetchDirect(videoId: string): Promise<unknown> {
  const url = new URL(UNISON_RANKINGS_URL);
  url.searchParams.set("v", videoId);
  const response = await fetchAsListener(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    throw new RankingLookupError(response.status, parseRetryAfter(response.headers.get("retry-after")));
  }
  return response.json();
}

/**
 * Asks Unison for the video's ranking, joining a request already in flight. With `fresh`, a request
 * in flight is not joined but followed by a new one, so the answer reflects anything done since.
 * Nothing is asked while lookups are backing off, or, unless `fresh`, for a video whose last lookup
 * failed recently.
 */
export function fetchRanking(videoId: string, fresh = false): Promise<void> {
  if (!VIDEO_ID.test(videoId)) return Promise.resolve();
  const pending = directFetches.get(videoId);
  if (pending && !fresh) return pending;
  if (lookupBlocked(videoId, fresh)) return pending ?? Promise.resolve();
  const listener = listenerVersion;
  const request = (pending ?? Promise.resolve())
    .then(() => {
      if (listener !== listenerVersion || Date.now() < backoffUntil) return;
      const requestedAt = Date.now();
      return fetchDirect(videoId).then(
        payload => {
          if (listener !== listenerVersion) return;
          if (!isRankingPayload(payload, videoId)) {
            noteLookupFailed(videoId, null);
            return;
          }
          noteLookupSucceeded(videoId);
          return applyRanking(videoId, payload, true, requestedAt, listener);
        },
        err => {
          if (listener === listenerVersion) noteLookupFailed(videoId, err);
          throw err;
        }
      );
    })
    .catch(err => warnUnison("ranking lookup failed", err))
    .finally(() => {
      if (directFetches.get(videoId) === request) directFetches.delete(videoId);
    });
  directFetches.set(videoId, request);
  return request;
}

/**
 * Makes sure a fresh ranking is on its way when no stream brought one, as when every source was
 * served from the lyric cache. A stream that opened recently has already been followed up on.
 */
export function ensureFreshRanking(videoId: string): void {
  if (streams.has(videoId) || isFresh(videoId)) return;
  const streamedAt = lastStreamAt.get(videoId);
  if (streamedAt !== undefined && Date.now() - streamedAt < RANKING_FRESH_MS) return;
  void fetchRanking(videoId);
}
