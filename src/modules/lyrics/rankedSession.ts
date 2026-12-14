/**
 * @fileoverview Ranked selection for one play of a song, live or in shadow mode.
 *
 * Wires the score-based selection to the song's ranking, YouTube's lyrics, agreement between
 * sources, the listener's pins and votes, and exploration. A pin holds against everything except a
 * source with a richer sync type than any the listener could pick from when they pinned; that one
 * replaces the pin (`upgradePin`) unless it fails the YouTube check or the listener rejected it. Live (the `rankedSelection` flag), it
 * decides what is shown. In shadow mode it sees the same answers as the priority-list selection, and
 * only logs what it would have shown, every swap it would have made and why, and what exploration
 * would have done, without remembering anything.
 */

import { logCore, logError } from "@core/logger";
import {
  adoptChallenger,
  canHoldOver,
  decideExploration,
  type ExplorationPlan,
  type ExploreCandidate,
  holdChallenger,
  mayExplore,
  rejectChallenger,
  switchBackFromChallenger,
} from "@modules/lyrics/exploration";
import { isUnisonKey, syncLevelOf } from "@modules/lyrics/providerPin";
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
import {
  createRankedSelection,
  PIN_TIER,
  type RankedScore,
  type SwapCause,
  type Verdict,
} from "@modules/lyrics/selection";
import type { YTLyricSourceResult } from "@modules/lyrics/providers/yt";
import { agreeingKeys, youtubeMismatch } from "@modules/lyrics/sourceAgreement";

const CHALLENGER_ID = "unison-challenger";
const syncRankOf = syncLevelOf;
/** Above the pin: a source richer than anything there was to pick from when the pin was made. */
const PIN_UPGRADE_TIER = PIN_TIER + 1;
const UNISON_KEY_BY_SYNC_RANK: Record<number, LyricSourceKey> = {
  3: "unison-richsynced",
  2: "unison-wordsynced",
  1: "unison-synced",
  0: "unison-plain",
};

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
  /** The richest sync level available when the pin was made; null when the pin cannot be replaced. */
  pinRichest: number | null;
  plan: ExplorationPlan;
  live: boolean;
  /** YouTube's lyrics: a string once known, null when there are none, undefined while unknown. */
  youtubeText: () => string | null | undefined;
  display: (key: LyricSourceKey, result: LyricSourceResult, cause: SwapCause, challenger: boolean) => void;
  displayNone: () => void;
  /** The listener upvoted the challenger on screen; it becomes their pin (with its own Unison id). */
  adopt: (key: LyricSourceKey, unisonLyricsId: number | null) => void;
  /** A richer source replaced the pin on screen; it becomes the pin. */
  upgradePin: (key: LyricSourceKey, unisonLyricsId: number | null, level: number) => void;
  /** The listener downvoted the source that replaced their pin; the old pin comes back. */
  restorePin: (level: number) => void;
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
  /** A richer source replaced the pin this play, so the pin is not dropped for failing to show. */
  readonly upgradedPin: boolean;
  /** Logs the order ranked selection settled on, for comparison with the priority list. */
  logSummary: () => void;
  dispose: () => void;
}

interface Candidate {
  key: LyricSourceKey;
  result: LyricSourceResult;
}

/** In shadow mode even a failure to set the session up must not cost the listener their lyrics. */
export function createRankedSession(options: RankedSessionOptions): RankedSession {
  if (options.live) return buildSession(options);
  try {
    return buildSession(options);
  } catch (err) {
    logError("Shadow ranking failed", err);
    return {
      report: () => {},
      offerChallenger: () => {},
      rescore: () => {},
      switchBack: () => {},
      displayedKey: null,
      holding: false,
      upgradedPin: false,
      logSummary: () => {},
      dispose: () => {},
    };
  }
}

function buildSession(options: RankedSessionOptions): RankedSession {
  const { videoId, keys, pinnedKeys, pinRichest, plan, live } = options;
  listenToPlayback();

  // In shadow mode nothing here may affect what is shown, so every way in is fenced off.
  const guard = <T>(run: () => T, fallback: T): T => {
    if (live) return run();
    try {
      return run();
    } catch (err) {
      logError("Shadow ranking failed", err);
      return fallback;
    }
  };

  const unisonEnabled = keys.some(isUnisonKey);
  const answered = new Map<string, Candidate | null>();
  /** YouTube's lyrics as reported through the yt-lyrics source, which can come before the caller's copy. */
  let reportedYoutube: string | null | undefined;
  const mismatchMemo = new WeakMap<LyricSourceResult, { text: string | null; value: number }>();
  let agreement: { revision: number; keys: Set<string> } = { revision: -1, keys: new Set() };
  let revision = 0;
  let awaited: string | null = null;
  let challengerShown: Candidate | null = null;
  /** The source that replaced the pin, once shown; the level it was saved with. */
  let pinUpgrade: { id: string; level: number } | null = null;
  /** The listener rejected the replacement this play; the pin holds again. */
  let pinUpgradeRejected = false;

  const ranking = () => currentRanking(videoId);
  const candidateOf = (id: string): Candidate | null => answered.get(id) ?? null;

  const youtubeText = (): string | null | undefined =>
    reportedYoutube !== undefined ? reportedYoutube : options.youtubeText();

  function mismatchOf(result: LyricSourceResult): number {
    const text = youtubeText() ?? null;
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

  /**
   * Whether this candidate replaces the pin: richer than anything there was to pick from when the pin
   * was made, checked against YouTube (it could otherwise be swapped back out mid-song) and matching
   * it unless the pin does not either, not hidden or rejected by the listener, and not net-downvoted.
   */
  function upgradesPin(id: string, candidate: Candidate, scored: CandidateScore): boolean {
    if (pinRichest === null || pinnedKeys.size === 0 || pinUpgradeRejected || id === CHALLENGER_ID) return false;
    if (pinnedKeys.has(candidate.key) || syncRankOf(candidate.key) <= pinRichest) return false;
    if (youtubeText() === undefined || scored.hidden || scored.downvoted) return false;
    if (scored.mismatch > 0 && !pinFailsYoutube()) return false;
    return scored.voteCount === 0 || scored.effectiveScore >= 0;
  }

  /** The pin has answered and none of its variants match YouTube's lyrics. */
  function pinFailsYoutube(): boolean {
    const pinned = [...answered.values()].filter(
      (candidate): candidate is Candidate => !!candidate && pinnedKeys.has(candidate.key)
    );
    return pinned.length > 0 && pinned.every(candidate => mismatchOf(candidate.result) > 0);
  }

  function rankedScore(id: string, candidate: Candidate, scored: CandidateScore): RankedScore {
    const tier = upgradesPin(id, candidate, scored)
      ? PIN_UPGRADE_TIER
      : pinnedKeys.has(candidate.key)
        ? PIN_TIER
        : scored.tier;
    return {
      tier,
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
        effectiveVotes: 0,
        effectiveScore: 0,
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
      effectiveVotes: scored.effectiveVotes,
      effectiveScore: scored.effectiveScore,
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
    // Unison's challenger comes with its personal answer; until then it can win the draw like any
    // provider that has not answered, and be held over for the next play.
    if (challengerPending()) {
      pool.push({
        ...exploreCandidate(CHALLENGER_ID),
        prior: priorOf(ranking(), UNISON_KEY_BY_SYNC_RANK[top.syncRank] ?? "unison-synced"),
        syncRank: top.syncRank,
      });
    }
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
        if (youtubeText() === undefined) {
          // It could still turn out not to match YouTube, and then it would have to be swapped out
          // mid-song. Shown from the next play instead, once the check has run.
          logCore(`Exploration: YouTube's lyrics are not known yet; holding ${chosen.key} over for the next play`);
          if (!decision.held) void holdChallenger(plan, fingerprint);
          return null;
        }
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
    keys: unisonEnabled ? [...keys, CHALLENGER_ID] : keys,
    explorationOnlyKey: CHALLENGER_ID,
    score: (id, candidate) => {
      const scored = scoreOf(id, candidate);
      return scored.hidden ? null : rankedScore(id, candidate, scored);
    },
    upperBound: id => {
      if (id === CHALLENGER_ID) {
        // Worth a capped wait only while this play may explore; otherwise it never holds anything up.
        return challengerPending()
          ? { tier: PIN_TIER - 1, rank: Infinity, prior: 1, syncRank: 0, penalized: false, voted: true }
          : { tier: -Infinity, rank: -Infinity, prior: 0, syncRank: 0, penalized: false, voted: false };
      }
      const key = id as LyricSourceKey;
      const bound = upperBoundFor(ranking(), key);
      return {
        ...bound,
        tier: pinnedKeys.has(key) ? PIN_TIER : bound.tier,
        syncRank: syncRankOf(key),
        penalized: false,
      };
    },
    referenceKey: "yt-lyrics",
    isPenalized: (_id, candidate) => mismatchOf(candidate.result) > 0,
    msUntilFirstLine: candidate => firstLineMs(candidate.result.lyrics) - playbackMs(),
    pickFirst,
    setTimer: (run, ms) => setTimeout(() => guard(run, undefined), ms),
    display: (id, candidate, cause) => {
      const challenger = id === CHALLENGER_ID || cause === "explore" || (selection.holding && cause === "changed");
      challengerShown = challenger ? candidate : null;
      noteUpgrade(id, candidate);
      if (live) {
        options.display(candidate.key, candidate.result, cause, challenger);
        return;
      }
      const lineStarted = firstLineMs(candidate.result.lyrics) <= playbackMs();
      logCore(
        `Shadow ranking: would ${cause === "first" || cause === "explore" ? "show" : "swap to"} ${candidate.key} (${cause}` +
          `${cause !== "first" && lineStarted ? ", after the first line" : ""}); ` +
          `the priority list shows ${options.legacyShown() ?? "nothing yet"}`
      );
    },
    displayNone: () => {
      challengerShown = null;
      if (live) options.displayNone();
      else logCore("Shadow ranking: would show no lyrics");
    },
  });

  /** Saves the source replacing the pin as the new pin the first time it shows. */
  function noteUpgrade(id: string, candidate: Candidate): void {
    if (pinUpgrade?.id === id) return;
    const scored = scoreOf(id, candidate);
    if (!upgradesPin(id, candidate, scored)) return;
    const level = syncRankOf(candidate.key);
    pinUpgrade = { id, level };
    logCore(`${live ? "" : "Shadow ranking: would "}replace the pin with ${candidate.key}, a richer sync type`);
    if (live) options.upgradePin(candidate.key, candidate.result.unisonData?.lyricsId ?? null, level);
  }

  function challengerPending(): boolean {
    return unisonEnabled && !answered.has(CHALLENGER_ID) && mayExplore(plan);
  }

  const displayedKey = (): LyricSourceKey | null => {
    const id = selection.displayedKey;
    return id === null ? null : (candidateOf(id)?.key ?? null);
  };

  function holdOverIfAwaited(id: string): void {
    if (awaited !== id || !candidateOf(id)) return;
    awaited = null;
    const topId = selection.ranked()[0];
    const arrived = exploreCandidate(id);
    if (topId && canHoldOver(plan, exploreCandidate(topId), arrived) && arrived.fingerprint) {
      logCore(`Exploration: ${id} arrived after the lyrics were shown; holding it over for the next play`);
      void holdChallenger(plan, arrived.fingerprint);
    }
  }

  const stopRanking = onRankingChanged(changed =>
    guard(() => {
      if (changed !== videoId) return;
      revision++;
      selection.rescore();
    }, undefined)
  );

  const stopVotes = onListenerVote(vote => guard(() => handleVote(vote), undefined));

  function handleVote(vote: Parameters<Parameters<typeof onListenerVote>[0]>[0]): void {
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
        if (live) options.adopt(shown.key, shown.result.unisonData?.lyricsId ?? null);
      }
      return;
    }
    if (wasChallenger && fingerprint) void rejectChallenger(plan, fingerprint);
    if (pinUpgrade?.id === shownId) {
      // The replacement was not wanted: the old pin comes back and holds against this level from now on.
      pinUpgradeRejected = true;
      if (live) options.restorePin(pinUpgrade.level);
      pinUpgrade = null;
      selection.rescore();
    }
    if (live) selection.invalidate(shownId);
    else logCore(`Shadow ranking: a downvote on ${shown.key} would switch to the next candidate`);
  }

  return {
    report(key, verdict) {
      guard(() => {
        if (key === "yt-lyrics" && verdict.kind !== "pending") {
          reportedYoutube =
            verdict.kind === "displayable" ? ((verdict.result as YTLyricSourceResult).text ?? null) : null;
        }
        if (verdict.kind === "pending") answered.delete(key);
        else answered.set(key, verdict.kind === "displayable" ? { key, result: verdict.result } : null);
        revision++;
        selection.report(
          key,
          verdict.kind === "displayable" ? { kind: "displayable", result: { key, result: verdict.result } } : verdict
        );
        holdOverIfAwaited(key);
      }, undefined);
    },
    offerChallenger(incoming) {
      guard(() => {
        const challenger = incoming && keys.includes(incoming.key) ? incoming : null;
        const offered = answered.get(CHALLENGER_ID);
        if (answered.has(CHALLENGER_ID) && offered?.result.fingerprint?.id === challenger?.result.fingerprint?.id) {
          return;
        }
        answered.set(CHALLENGER_ID, challenger);
        selection.report(
          CHALLENGER_ID,
          challenger ? { kind: "displayable", result: challenger } : { kind: "rejected" }
        );
        holdOverIfAwaited(CHALLENGER_ID);
      }, undefined);
    },
    rescore() {
      guard(() => selection.rescore(), undefined);
    },
    switchBack() {
      guard(() => {
        const fingerprint = challengerShown?.result.fingerprint?.id;
        if (fingerprint) void switchBackFromChallenger(plan, fingerprint);
        selection.release();
      }, undefined);
    },
    get displayedKey() {
      return guard(displayedKey, null);
    },
    get holding() {
      return guard(() => selection.holding, false);
    },
    get upgradedPin() {
      // In shadow mode nothing was saved, so the priority list's pin handling must not change.
      return live && pinUpgrade !== null;
    },
    logSummary() {
      guard(logOrder, undefined);
    },
    dispose() {
      stopRanking();
      stopVotes();
      guard(() => selection.dispose(), undefined);
    },
  };

  function logOrder(): void {
    const order = selection.ranked().map(id => {
      const candidate = candidateOf(id);
      if (!candidate) return id;
      const scored = scoreOf(id, candidate);
      return `${candidate.key} ${scored.rank.toFixed(2)}${scored.tier === 1 ? " proven" : ""}`;
    });
    const shown = displayedKey();
    const legacy = options.legacyShown();
    const verdict = live ? "ranked selection shows" : shown === legacy ? "agrees with the priority list:" : "differs:";
    logCore(
      `${live ? "" : "Shadow ranking: "}${verdict} ${shown ?? "nothing"}${live || shown === legacy ? "" : ` (priority list: ${legacy ?? "nothing"})`}; ` +
        `order ${order.join(", ") || "empty"}`
    );
  }
}
