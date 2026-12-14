/**
 * @fileoverview Picks which provider's lyrics to show while the providers answer in any order.
 *
 * Every provider reports a verdict: still pending, displayable, or rejected (no lyrics, or lyrics
 * that failed validation). The best displayable one is shown once nothing ranked above it can still
 * arrive. Until then a short quiet period lets a burst of answers settle, so the view is built, and
 * translations are requested, once rather than once per answer. After lyrics are shown the same rule
 * upgrades them: a better-ranked arrival replaces them, a worse-ranked one is ignored.
 */

import {
  LYRICS_FIRST_LINE_LEAD_MS,
  LYRICS_RICHER_SWAP_MARGIN,
  LYRICS_SELECTION_QUIET_MS,
  LYRICS_VOTED_WAIT_MS,
  LYRICS_YT_WAIT_MS,
} from "@constants";

export type Verdict<R> = { kind: "pending" } | { kind: "rejected" } | { kind: "displayable"; result: R };

interface SelectionOptions<K, R> {
  /** Providers best first. */
  order: readonly K[];
  display: (key: K, result: R) => void;
  /** What was shown was withdrawn and every provider has answered without anything to replace it. */
  displayNone?: () => void;
  quietMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface Selection<K, R> {
  report: (key: K, verdict: Verdict<R>) => void;
  /** The provider on screen, if any. */
  readonly displayedKey: K | null;
  dispose: () => void;
}

export function createSelection<K, R>(options: SelectionOptions<K, R>): Selection<K, R> {
  const { order, display } = options;
  const quietMs = options.quietMs ?? LYRICS_SELECTION_QUIET_MS;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const verdicts = new Map<K, Verdict<R>>();
  let displayed: { key: K; result: R } | null = null;
  let timer: unknown = null;
  let disposed = false;

  const verdictOf = (key: K): Verdict<R> => verdicts.get(key) ?? { kind: "pending" };

  /** The best displayable provider, and whether nothing ranked above it is still pending. */
  function best(): { key: K; result: R; settled: boolean } | null {
    let settled = true;
    for (const key of order) {
      const verdict = verdictOf(key);
      if (verdict.kind === "displayable") return { key, result: verdict.result, settled };
      if (verdict.kind === "pending") settled = false;
    }
    return null;
  }

  function cancelTimer(): void {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function flush(): void {
    cancelTimer();
    const next = best();
    if (disposed || !next || (displayed && displayed.key === next.key && displayed.result === next.result)) return;
    displayed = { key: next.key, result: next.result };
    display(next.key, next.result);
  }

  function evaluate(): void {
    if (disposed) return;
    const next = best();
    if (
      !next &&
      displayed &&
      verdictOf(displayed.key).kind !== "displayable" &&
      order.every(key => verdictOf(key).kind !== "pending")
    ) {
      cancelTimer();
      displayed = null;
      options.displayNone?.();
      return;
    }
    if (!next || (displayed && displayed.key === next.key && displayed.result === next.result)) {
      cancelTimer();
      return;
    }
    if (next.settled) flush();
    else if (timer === null) timer = setTimer(flush, quietMs);
  }

  return {
    report(key, verdict) {
      verdicts.set(key, verdict);
      evaluate();
    },
    get displayedKey() {
      return displayed?.key ?? null;
    },
    dispose() {
      disposed = true;
      cancelTimer();
    },
  };
}

// -- Ranked selection --------------------------

/** How a ranked candidate compares: tier first (pins, proven), then rank, then prior. */
export interface RankedScore {
  tier: number;
  rank: number;
  prior: number;
  /** Sync richness: 3 syllable, 2 word, 1 line, 0 unsynced. */
  syncRank: number;
  /** It carries a YouTube mismatch penalty. */
  penalized: boolean;
}

/** Why the lyrics on screen were chosen or changed. */
export type SwapCause =
  | "first"
  | "upgrade"
  | "invalidated"
  | "youtube"
  | "richer"
  | "pinned"
  | "changed"
  | "listener"
  | "explore"
  | "switch-back";

interface RankedSelectionOptions<K, R> {
  keys: readonly K[];
  /** Eligible for pickFirst, excluded from ordinary ranking and swaps. */
  explorationOnlyKey?: K;
  /** The score of a displayable result, or null when it must not be shown (hidden). */
  score: (key: K, result: R) => RankedScore | null;
  /** The best a provider that has not answered could score; `voted` when that comes from votes. */
  upperBound: (key: K) => RankedScore & { voted: boolean };
  /** The source whose lyrics every candidate is checked against; it is briefly waited for. */
  referenceKey?: K;
  /** Whether a result fails that check. A held pick that does is no longer protected from swaps. */
  isPenalized?: (key: K, result: R) => boolean;
  display: (key: K, result: R, cause: SwapCause) => void;
  displayNone?: () => void;
  /** Milliseconds until the result's first lyric line starts, negative once it has. */
  msUntilFirstLine: (result: R) => number;
  /**
   * Asked once, when the first lyrics are about to show, with the displayable keys best first. A key
   * returned is shown instead and held: rank-driven upgrades stay off while it shows.
   */
  pickFirst?: (ranked: K[]) => K | null;
  quietMs?: number;
  referenceWaitMs?: number;
  votedWaitMs?: number;
  firstLineLeadMs?: number;
  richerMargin?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface RankedSelection<K, R> extends Selection<K, R> {
  /** The ranking or the reference lyrics changed; scores are read again. */
  rescore: () => void;
  /** The listener rejected this candidate (a downvote). It is dropped and, if shown, replaced at once. */
  invalidate: (key: K) => void;
  /** Ends a held pick (exploration's "Switch back") and shows the best candidate. */
  release: () => void;
  /** The candidate shown was picked by `pickFirst` and is still held. */
  readonly holding: boolean;
  /** Displayable candidates, best first. */
  ranked: () => K[];
}

/** The tier of the listener's own pin, which replaces anything below it at any point in the song. */
export const PIN_TIER = 2;

function compareScores(a: RankedScore, b: RankedScore): number {
  return a.tier - b.tier || a.rank - b.rank || a.prior - b.prior;
}

/**
 * Selection by score instead of a fixed order. A provider that has not answered is waited for only
 * while its upper bound beats the best displayable result: for the quiet period, up to the reference
 * wait while YouTube's lyrics are unknown, and, when votes put a slow provider on top, until the
 * voted wait runs out or the first lyric line is near. Before the first line starts anything better
 * replaces what is shown. After it, only an invalidated result (withdrawn, hidden, rejected by the
 * listener or failing the YouTube check), the listener's pin, or a richer sync type that outranks it
 * by the margin does.
 */
export function createRankedSelection<K, R>(options: RankedSelectionOptions<K, R>): RankedSelection<K, R> {
  const { keys, score, upperBound, referenceKey, display, msUntilFirstLine } = options;
  const quietMs = options.quietMs ?? LYRICS_SELECTION_QUIET_MS;
  const referenceWaitMs = options.referenceWaitMs ?? LYRICS_YT_WAIT_MS;
  const votedWaitMs = options.votedWaitMs ?? LYRICS_VOTED_WAIT_MS;
  const firstLineLeadMs = options.firstLineLeadMs ?? LYRICS_FIRST_LINE_LEAD_MS;
  const richerMargin = options.richerMargin ?? LYRICS_RICHER_SWAP_MARGIN;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const verdicts = new Map<K, Verdict<R>>();
  const rejected = new Set<K>();
  let displayed: { key: K; result: R } | null = null;
  let held: K | null = null;
  let firstDisplayableAt: number | null = null;
  let timer: unknown = null;
  let timerDue = 0;
  let waitStartedAt: number | null = null;
  let disposed = false;

  const verdictOf = (key: K): Verdict<R> => verdicts.get(key) ?? { kind: "pending" };

  function candidates(): { key: K; result: R; score: RankedScore }[] {
    const list: { key: K; result: R; score: RankedScore }[] = [];
    for (const key of keys) {
      if (key === options.explorationOnlyKey) continue;
      const verdict = verdictOf(key);
      if (verdict.kind !== "displayable" || rejected.has(key)) continue;
      const scored = score(key, verdict.result);
      if (scored) list.push({ key, result: verdict.result, score: scored });
    }
    return list.sort((a, b) => compareScores(b.score, a.score));
  }

  /** Whether nothing pending could beat `top`, and what is being waited for if something could. */
  function waitState(top: RankedScore | null): { settled: boolean; voted: boolean; reference: boolean } {
    let settled = true;
    let voted = false;
    let reference = false;
    for (const key of keys) {
      if (rejected.has(key) || verdictOf(key).kind !== "pending") continue;
      if (key === referenceKey && top) {
        settled = false;
        reference = true;
      }
      const bound = upperBound(key);
      if (!top || compareScores(bound, top) > 0) {
        settled = false;
        if (bound.voted) voted = true;
      }
    }
    return { settled, voted, reference };
  }

  function cancelTimer(): void {
    if (timer !== null) clearTimer(timer);
    timer = null;
    waitStartedAt = null;
  }

  function armTimer(top: R, wait: { voted: boolean; reference: boolean }): void {
    const at = now();
    waitStartedAt ??= at;
    const firstAt = firstDisplayableAt ?? at;
    let due = waitStartedAt + quietMs;
    if (wait.reference) due = Math.max(due, firstAt + referenceWaitMs);
    if (wait.voted) {
      due = Math.max(due, Math.min(firstAt + votedWaitMs, at + msUntilFirstLine(top) - firstLineLeadMs));
    }
    if (timer !== null && due <= timerDue) return;
    if (timer !== null) clearTimer(timer);
    timerDue = due;
    timer = setTimer(
      () => {
        timer = null;
        waitStartedAt = null;
        evaluate(true);
      },
      Math.max(0, due - at)
    );
  }

  function show(key: K, result: R, cause: SwapCause): void {
    cancelTimer();
    displayed = { key, result };
    display(key, result, cause);
  }

  function evaluate(timerFired: boolean): void {
    if (disposed) return;
    const list = candidates();
    const top = list[0] ?? null;
    const wait = waitState(top?.score ?? null);
    const ready = wait.settled || timerFired;

    if (!displayed) {
      if (!top) {
        cancelTimer();
        return;
      }
      if (!ready) {
        armTimer(top.result, wait);
        return;
      }
      const pick = options.pickFirst?.(list.map(candidate => candidate.key)) ?? null;
      const picked = pick === null ? null : verdictOf(pick);
      if (
        pick !== null &&
        picked?.kind === "displayable" &&
        !rejected.has(pick) &&
        score(pick, picked.result) !== null
      ) {
        held = pick;
        show(pick, picked.result, "explore");
      } else {
        show(top.key, top.result, "first");
      }
      return;
    }

    const current = displayed;
    const currentVerdict = verdictOf(current.key);
    // As in exploration, a mismatch is inconclusive when the top result also fails the check.
    if (held === current.key && !top?.score.penalized && options.isPenalized?.(current.key, current.result))
      held = null;
    const shownScore = currentVerdict.kind === "displayable" ? score(current.key, currentVerdict.result) : null;
    if (currentVerdict.kind === "displayable" && shownScore && !rejected.has(current.key)) {
      if (currentVerdict.result !== current.result) {
        show(current.key, currentVerdict.result, "changed");
        return;
      }
      if (held !== null || !top || top.key === current.key) {
        cancelTimer();
        return;
      }
      if (compareScores(top.score, shownScore) <= 0) {
        cancelTimer();
        return;
      }
      let cause: SwapCause | null = null;
      if (msUntilFirstLine(current.result) > 0) cause = "upgrade";
      else if (top.score.tier >= PIN_TIER && top.score.tier > shownScore.tier) cause = "pinned";
      else if (shownScore.penalized) cause = "youtube";
      else if (top.score.syncRank > shownScore.syncRank && top.score.rank - shownScore.rank >= richerMargin) {
        cause = "richer";
      }
      if (cause === null) {
        cancelTimer();
        return;
      }
      if (ready) show(top.key, top.result, cause);
      else armTimer(top.result, wait);
      return;
    }

    if (held === current.key) held = null;
    const hidden = currentVerdict.kind === "displayable" && shownScore === null;
    if (!top) {
      cancelTimer();
      if (hidden || keys.every(key => verdictOf(key).kind !== "pending")) {
        displayed = null;
        options.displayNone?.();
      }
      return;
    }
    if (hidden || ready) show(top.key, top.result, "invalidated");
    else armTimer(top.result, wait);
  }

  function showBest(cause: SwapCause): void {
    const top = candidates()[0];
    if (!top) {
      evaluate(true);
      return;
    }
    if (displayed?.key === top.key && displayed.result === top.result) return;
    show(top.key, top.result, cause);
  }

  return {
    report(key, verdict) {
      verdicts.set(key, verdict);
      if (verdict.kind === "displayable" && firstDisplayableAt === null) firstDisplayableAt = now();
      evaluate(false);
    },
    rescore() {
      evaluate(false);
    },
    invalidate(key) {
      if (disposed) return;
      rejected.add(key);
      if (held === key) held = null;
      if (displayed?.key === key) showBest("listener");
      else evaluate(false);
    },
    release() {
      if (disposed || held === null) return;
      held = null;
      showBest("switch-back");
    },
    get holding() {
      return held !== null && displayed?.key === held;
    },
    ranked() {
      return candidates().map(candidate => candidate.key);
    },
    get displayedKey() {
      return displayed?.key ?? null;
    },
    dispose() {
      disposed = true;
      cancelTimer();
    },
  };
}
