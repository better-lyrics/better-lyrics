/**
 * @fileoverview Ranked selection for one play of a song, live or in shadow mode.
 *
 * Wires the score-based selection to the song's ranking, YouTube's lyrics, agreement between
 * sources, the listener's pins and votes, and exploration. Live (the `rankedSelection` flag), it
 * decides what is shown. In shadow mode it sees the same answers as the priority-list selection, and
 * only logs what it would have shown, every swap it would have made and why, and what exploration
 * would have done, without remembering anything.
 */

import { PROVIDER_CONFIGS, type SyncType } from "@constants";
import { logCore } from "@core/logger";
import {
  adoptChallenger,
  canHoldOver,
  decideExploration,
  type ExplorationPlan,
  type ExploreCandidate,
  holdChallenger,
  rejectChallenger,
  switchBackFromChallenger,
} from "@modules/lyrics/exploration";
import type { Lyric, LyricSourceKey, LyricSourceResult } from "@modules/lyrics/providers/shared";
import {
  type CandidateScore,
  currentRanking,
  onListenerVote,
  onRankingChanged,
  priorOf,
  scoreCandidate,
  upperBoundFor,
} from "@modules/lyrics/ranking";
import { createRankedSelection, type RankedScore, type SwapCause, type Verdict } from "@modules/lyrics/selection";
import { agreeingKeys, youtubeMismatch } from "@modules/lyrics/sourceAgreement";

const CHALLENGER_ID = "unison-challenger";
const SYNC_RANK: Record<SyncType, number> = { syllable: 3, word: 2, line: 1, unsynced: 0 };
const SYNC_TYPE_BY_KEY = new Map(PROVIDER_CONFIGS.map(config => [config.key, config.syncType]));
const syncRankOf = (key: LyricSourceKey): number => SYNC_RANK[SYNC_TYPE_BY_KEY.get(key) ?? "unsynced"];

// -- Playback clock --------------------------

const playback = { timeS: 0, wall: 0, playing: false, rate: 1 };
let listeningToPlayback = false;

interface PlayerTimeDetail {
  currentTime: number;
  browserTime: number;
  playing: boolean;
  playbackRate?: number;
}

function listenToPlayback(): void {
  if (listeningToPlayback) return;
  listeningToPlayback = true;
  document.addEventListener("blyrics-send-player-time", event => {
    const detail = (event as CustomEvent<PlayerTimeDetail>).detail;
    playback.timeS = detail.currentTime;
    playback.wall = detail.browserTime;
    playback.playing = detail.playing;
    playback.rate = detail.playbackRate ?? 1;
  });
}

function playbackMs(): number {
  const elapsed = playback.playing ? Math.max(0, Date.now() - playback.wall) * playback.rate : 0;
  return playback.timeS * 1000 + elapsed;
}

function firstLineMs(lyrics: readonly Lyric[] | null): number {
  const first = lyrics?.find(line => !line.isInstrumental && line.words.trim() !== "");
  return first?.startTimeMs ?? 0;
}

// -- Session --------------------------

interface RankedSessionOptions {
  /** The video the ranking is kept for: the audio counterpart when the video id was swapped. */
  videoId: string;
  keys: readonly LyricSourceKey[];
  pinnedKeys: ReadonlySet<LyricSourceKey>;
  plan: ExplorationPlan;
  live: boolean;
  /** YouTube's lyrics: a string once known, null when there are none, undefined while unknown. */
  youtubeText: () => string | null | undefined;
  display: (key: LyricSourceKey, result: LyricSourceResult, cause: SwapCause, challenger: boolean) => void;
  displayNone: () => void;
  /** The listener upvoted the challenger on screen; it becomes their pin. */
  adopt: (key: LyricSourceKey) => void;
  /** What the priority list shows, for the shadow log. */
  legacyShown: () => LyricSourceKey | null;
}

interface RankedSession {
  report: (key: LyricSourceKey, verdict: Verdict<LyricSourceResult>) => void;
  /** Unison's cold challenger for this play, or null once it is known there is none. */
  offerChallenger: (challenger: { key: LyricSourceKey; result: LyricSourceResult } | null) => void;
  rescore: () => void;
  /** Exploration's "Switch back". */
  switchBack: () => void;
  readonly displayedKey: LyricSourceKey | null;
  readonly holding: boolean;
  /** Logs the order ranked selection settled on, for comparison with the priority list. */
  logSummary: () => void;
  dispose: () => void;
}

interface Candidate {
  key: LyricSourceKey;
  result: LyricSourceResult;
}

export function createRankedSession(options: RankedSessionOptions): RankedSession {
  const { videoId, keys, pinnedKeys, plan, live } = options;
  listenToPlayback();

  const answered = new Map<string, Candidate | null>();
  const mismatchMemo = new WeakMap<LyricSourceResult, { text: string | null; value: number }>();
  let agreement: { revision: number; keys: Set<string> } = { revision: -1, keys: new Set() };
  let revision = 0;
  let awaited: string | null = null;
  let challengerShown: Candidate | null = null;

  const shadow = (message: string) => logCore(`Shadow ranking: ${message}`);
  const ranking = () => currentRanking(videoId);
  const candidateOf = (id: string): Candidate | null => answered.get(id) ?? null;

  function mismatchOf(result: LyricSourceResult): number {
    const text = options.youtubeText() ?? null;
    const memo = mismatchMemo.get(result);
    if (memo && memo.text === text) return memo.value;
    const value = result.lyrics ? youtubeMismatch(result.lyrics.map(line => `${line.words}\n`).join(""), text) : 0;
    mismatchMemo.set(result, { text, value });
    return value;
  }

  function agreeingIds(): Set<string> {
    if (agreement.revision === revision) return agreement.keys;
    const entries = keys
      .filter(key => key !== "yt-lyrics")
      .flatMap(key => {
        const candidate = candidateOf(key);
        return candidate?.result.lyrics
          ? [{ key, source: candidate.result.source, text: candidate.result.lyrics.map(l => l.words).join("\n") }]
          : [];
      })
      .sort((a, b) => priorOf(ranking(), b.key) - priorOf(ranking(), a.key));
    agreement = { revision, keys: new Set(agreeingKeys(entries)) };
    return agreement.keys;
  }

  function scoreOf(id: string, candidate: Candidate): CandidateScore {
    const unisonData = candidate.result.unisonData;
    return scoreCandidate(ranking(), {
      key: candidate.key,
      fingerprint: candidate.result.fingerprint?.id ?? null,
      unisonId: unisonData?.lyricsId ?? null,
      unisonVote: unisonData?.vote ?? null,
      youtubeMismatch: mismatchOf(candidate.result),
      agrees: id !== CHALLENGER_ID && agreeingIds().has(id),
    });
  }

  function rankedScore(id: string, candidate: Candidate, scored: CandidateScore): RankedScore {
    return {
      tier: pinnedKeys.has(candidate.key) ? 2 : scored.tier,
      rank: scored.rank,
      prior: scored.prior,
      syncRank: syncRankOf(candidate.key),
      penalized: scored.mismatch > 0,
    };
  }

  function exploreCandidate(id: string): ExploreCandidate {
    const candidate = candidateOf(id);
    if (!candidate) {
      const key = id as LyricSourceKey;
      return {
        id,
        fingerprint: null,
        prior: priorOf(ranking(), key),
        syncRank: syncRankOf(key),
        lineCount: null,
        mismatch: 0,
        hidden: false,
        downvoted: false,
        voteCount: 0,
        effectiveScore: 0,
        votes: null,
      };
    }
    const scored = scoreOf(id, candidate);
    return {
      id,
      fingerprint: candidate.result.fingerprint?.id ?? null,
      prior: scored.prior,
      syncRank: syncRankOf(candidate.key),
      lineCount: candidate.result.fingerprint?.lineCount ?? candidate.result.lyrics?.length ?? null,
      mismatch: scored.mismatch,
      hidden: scored.hidden,
      downvoted: scored.downvoted,
      voteCount: scored.voteCount,
      effectiveScore: scored.effectiveScore,
      votes: scored.votes,
    };
  }

  function pickFirst(ranked: string[]): string | null {
    const topId = ranked[0];
    const topCandidate = topId === undefined ? null : candidateOf(topId);
    if (!topCandidate) return null;
    const top = { ...exploreCandidate(topId), confidence: scoreOf(topId, topCandidate).confidence };
    const pool = [
      ...[...answered.entries()].flatMap(([id, candidate]) =>
        candidate && candidate.result.fingerprint ? [exploreCandidate(id)] : []
      ),
      ...keys.filter(key => !answered.has(key)).map(key => exploreCandidate(key)),
    ];
    const decision = decideExploration(plan, top, pool);
    const describe = `coin ${plan.coin.toFixed(3)}, propensity ${plan.propensity}, top ${topCandidate.key}`;
    switch (decision.kind) {
      case "none":
        logCore(`Exploration: not this play (${decision.reason}; ${describe})`);
        return null;
      case "wait":
        awaited = decision.id;
        logCore(`Exploration: ${decision.id} won the draw but has not answered; it can show from the next play`);
        return null;
      case "show": {
        const chosen = candidateOf(decision.id);
        const fingerprint = chosen?.result.fingerprint?.id;
        if (!chosen || !fingerprint) return null;
        logCore(
          `Exploration: ${live ? "showing" : "would show"} ${chosen.key} ${fingerprint}` +
            `${decision.held ? " (held over)" : ""} instead of ${topCandidate.key} (${describe})`
        );
        void holdChallenger(plan, fingerprint);
        return decision.id;
      }
    }
  }

  const selection = createRankedSelection<string, Candidate>({
    keys: [...keys, CHALLENGER_ID],
    score: (id, candidate) => {
      if (id === CHALLENGER_ID) return null;
      const scored = scoreOf(id, candidate);
      return scored.hidden ? null : rankedScore(id, candidate, scored);
    },
    upperBound: id => {
      if (id === CHALLENGER_ID)
        return { tier: -Infinity, rank: -Infinity, prior: 0, syncRank: 0, penalized: false, voted: false };
      const key = id as LyricSourceKey;
      const bound = upperBoundFor(ranking(), key);
      return { ...bound, tier: pinnedKeys.has(key) ? 2 : bound.tier, syncRank: syncRankOf(key), penalized: false };
    },
    referenceKey: "yt-lyrics",
    msUntilFirstLine: candidate => firstLineMs(candidate.result.lyrics) - playbackMs(),
    pickFirst,
    display: (id, candidate, cause) => {
      const challenger = id === CHALLENGER_ID || cause === "explore" || (selection.holding && cause === "changed");
      challengerShown = challenger ? candidate : null;
      if (live) {
        options.display(candidate.key, candidate.result, cause, challenger);
        return;
      }
      const lineStarted = firstLineMs(candidate.result.lyrics) <= playbackMs();
      shadow(
        `would ${cause === "first" || cause === "explore" ? "show" : "swap to"} ${candidate.key} (${cause}` +
          `${cause !== "first" && lineStarted ? ", after the first line" : ""}); ` +
          `the priority list shows ${options.legacyShown() ?? "nothing yet"}`
      );
    },
    displayNone: () => {
      challengerShown = null;
      if (live) options.displayNone();
      else shadow("would show no lyrics");
    },
  });

  const displayedKey = (): LyricSourceKey | null => {
    const id = selection.displayedKey;
    return id === null ? null : (candidateOf(id)?.key ?? null);
  };

  const stopRanking = onRankingChanged(changed => {
    if (changed !== videoId) return;
    revision++;
    selection.rescore();
  });

  const stopVotes = onListenerVote(vote => {
    if (vote.videoId !== videoId || vote.vote === null) return;
    const shownId = selection.displayedKey;
    const shown = shownId === null ? null : candidateOf(shownId);
    if (!shownId || !shown) return;
    const matches = vote.fingerprint
      ? shown.result.fingerprint?.id === vote.fingerprint
      : vote.providerKey === shown.key && !!shown.result.unisonData;
    if (!matches) return;
    const fingerprint = shown.result.fingerprint?.id;
    const wasChallenger = selection.holding;
    if (vote.vote === 1) {
      if (wasChallenger && fingerprint) {
        adoptChallenger(plan, fingerprint);
        if (live) options.adopt(shown.key);
      }
      return;
    }
    if (wasChallenger && fingerprint) void rejectChallenger(plan, fingerprint);
    if (live) selection.invalidate(shownId);
    else shadow(`a downvote on ${shown.key} would switch to the next candidate`);
  });

  return {
    report(key, verdict) {
      if (verdict.kind === "pending") answered.delete(key);
      else answered.set(key, verdict.kind === "displayable" ? { key, result: verdict.result } : null);
      revision++;
      selection.report(
        key,
        verdict.kind === "displayable" ? { kind: "displayable", result: { key, result: verdict.result } } : verdict
      );
      if (awaited === key && verdict.kind === "displayable") {
        awaited = null;
        const topId = selection.ranked()[0];
        const arrived = exploreCandidate(key);
        if (topId && canHoldOver(plan, exploreCandidate(topId), arrived) && arrived.fingerprint) {
          logCore(`Exploration: ${key} arrived after the lyrics were shown; holding it over for the next play`);
          void holdChallenger(plan, arrived.fingerprint);
        }
      }
    },
    offerChallenger(challenger) {
      const offered = answered.get(CHALLENGER_ID);
      if (answered.has(CHALLENGER_ID) && offered?.result.fingerprint?.id === challenger?.result.fingerprint?.id) return;
      answered.set(CHALLENGER_ID, challenger);
      selection.report(CHALLENGER_ID, challenger ? { kind: "displayable", result: challenger } : { kind: "rejected" });
    },
    rescore() {
      selection.rescore();
    },
    switchBack() {
      const fingerprint = challengerShown?.result.fingerprint?.id;
      if (fingerprint) void switchBackFromChallenger(plan, fingerprint);
      selection.release();
    },
    get displayedKey() {
      return displayedKey();
    },
    get holding() {
      return selection.holding;
    },
    logSummary() {
      const order = selection.ranked().map(id => {
        const candidate = candidateOf(id);
        if (!candidate) return id;
        const scored = scoreOf(id, candidate);
        return `${candidate.key} ${scored.rank.toFixed(2)}${scored.tier === 1 ? " proven" : ""}`;
      });
      const shown = displayedKey();
      const legacy = options.legacyShown();
      const verdict = live
        ? "ranked selection shows"
        : shown === legacy
          ? "agrees with the priority list:"
          : "differs:";
      (live ? logCore : shadow)(
        `${verdict} ${shown ?? "nothing"}${live || shown === legacy ? "" : ` (priority list: ${legacy ?? "nothing"})`}; ` +
          `order ${order.join(", ") || "empty"}`
      );
    },
    dispose() {
      stopRanking();
      stopVotes();
      selection.dispose();
    },
  };
}
