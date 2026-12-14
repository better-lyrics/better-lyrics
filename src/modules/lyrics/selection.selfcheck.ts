import { strict as assert } from "node:assert";
import { createRankedSelection, createSelection, type RankedScore } from "@modules/lyrics/selection";

function setup() {
  const shown: string[] = [];
  let pending: (() => void) | null = null;
  const selection = createSelection<string, string>({
    order: ["a", "b", "c"],
    display: (key, result) => shown.push(`${key}:${result}`),
    setTimer: fn => {
      pending = fn;
      return 1;
    },
    clearTimer: () => {
      pending = null;
    },
  });
  const fire = () => {
    const fn = pending;
    pending = null;
    fn?.();
  };
  return { selection, shown, fire, armed: () => pending !== null };
}

{
  const { selection, shown } = setup();
  selection.report("a", { kind: "displayable", result: "1" });
  assert.deepEqual(shown, ["a:1"], "the top provider shows at once");
  selection.report("b", { kind: "displayable", result: "1" });
  assert.deepEqual(shown, ["a:1"], "a lower provider after a higher one is ignored");
}

{
  const { selection, shown, fire, armed } = setup();
  selection.report("c", { kind: "displayable", result: "1" });
  assert.deepEqual(shown, [], "a lower provider waits while higher ones are pending");
  assert.ok(armed(), "the quiet period starts");
  selection.report("b", { kind: "displayable", result: "1" });
  assert.deepEqual(shown, [], "a better arrival inside the quiet period does not show early");
  fire();
  assert.deepEqual(shown, ["b:1"], "the quiet period shows the best answer so far, once");
  selection.report("a", { kind: "rejected" });
  assert.deepEqual(shown, ["b:1"], "nothing changes when the shown provider becomes the settled best");
}

{
  const { selection, shown, armed } = setup();
  selection.report("b", { kind: "displayable", result: "1" });
  selection.report("a", { kind: "rejected" });
  assert.deepEqual(shown, ["b:1"], "once nothing above it is pending, the best answer shows without waiting");
  assert.ok(!armed(), "and the quiet period is cancelled");
}

{
  const { selection, shown, fire } = setup();
  selection.report("c", { kind: "displayable", result: "1" });
  fire();
  selection.report("a", { kind: "displayable", result: "1" });
  assert.deepEqual(shown, ["c:1", "a:1"], "a higher provider arriving later upgrades the view");
  selection.report("a", { kind: "displayable", result: "2" });
  assert.deepEqual(shown, ["c:1", "a:1", "a:2"], "changed lyrics from the shown provider replace it");
  selection.report("a", { kind: "rejected" });
  fire();
  assert.deepEqual(shown, ["c:1", "a:1", "a:2", "c:1"], "a retracted provider falls back to the next best");
}

{
  let cleared = 0;
  const shown: string[] = [];
  const selection = createSelection<string, string>({
    order: ["a", "b"],
    display: key => shown.push(key),
    displayNone: () => cleared++,
  });
  selection.report("b", { kind: "rejected" });
  selection.report("a", { kind: "displayable", result: "1" });
  selection.report("a", { kind: "rejected" });
  assert.deepEqual(
    [shown, cleared, selection.displayedKey],
    [["a"], 1, null],
    "withdrawn lyrics with no fallback clear"
  );
}

{
  const { selection, shown, fire } = setup();
  selection.report("c", { kind: "displayable", result: "1" });
  selection.dispose();
  fire();
  selection.report("a", { kind: "displayable", result: "1" });
  assert.deepEqual(shown, [], "nothing shows after the song is left");
}

// -- Ranked selection --------------------------

function rankedSetup(
  bounds: Record<string, { rank: number; voted?: boolean }>,
  pick?: string,
  extra: { tiers?: Record<string, number>; penalized?: Set<string>; hidden?: Set<string> } = {}
) {
  let clock = 0;
  let lineAt = 10_000;
  const shown: string[] = [];
  const timers: { due: number; fn: () => void }[] = [];
  const sync: Record<string, number> = { a: 1, b: 1, rich: 3 };
  const selection = createRankedSelection<string, number>({
    keys: Object.keys(bounds),
    score: (key, rank) =>
      extra.hidden?.has(key)
        ? null
        : {
            tier: extra.tiers?.[key] ?? 0,
            rank,
            prior: 0,
            syncRank: sync[key] ?? 1,
            penalized: extra.penalized?.has(key) ?? false,
          },
    upperBound: key => ({
      tier: extra.tiers?.[key] ?? 0,
      rank: bounds[key].rank,
      prior: 0,
      syncRank: 1,
      penalized: false,
      voted: !!bounds[key].voted,
    }),
    display: (key, rank, cause) => shown.push(`${key}:${rank}:${cause}`),
    msUntilFirstLine: () => lineAt - clock,
    pickFirst: () => pick ?? null,
    isPenalized: key => extra.penalized?.has(key) ?? false,
    now: () => clock,
    setTimer: (fn, ms) => {
      const timer = { due: clock + ms, fn };
      timers.push(timer);
      return timer;
    },
    clearTimer: handle => timers.splice(timers.indexOf(handle as (typeof timers)[number]), 1),
  });
  const advance = (ms: number) => {
    clock += ms;
    for (const timer of timers.filter(t => t.due <= clock)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.fn();
    }
  };
  return { selection, shown, advance, startLine: () => (lineAt = clock) };
}

{
  const { selection, shown, advance } = rankedSetup({ a: { rank: 2, voted: true }, b: { rank: 1 } });
  selection.report("b", { kind: "displayable", result: 1 });
  advance(1000);
  assert.deepEqual(shown, [], "a voted-up provider still pending is waited for past the quiet period");
  advance(500);
  assert.deepEqual(shown, ["b:1:first"], "but only until the voted wait runs out");
}

{
  const { selection, shown, startLine } = rankedSetup({ a: { rank: 1 }, b: { rank: 1 }, rich: { rank: 1 } });
  selection.report("a", { kind: "displayable", result: 1 });
  selection.report("rich", { kind: "rejected" });
  selection.report("b", { kind: "rejected" });
  startLine();
  selection.report("b", { kind: "displayable", result: 1.1 });
  assert.deepEqual(shown, ["a:1:first"], "after the first line, a better rank of the same sync type waits");
  selection.report("rich", { kind: "displayable", result: 1.2 });
  assert.deepEqual(shown, ["a:1:first"], "a richer sync type needs to outrank by the margin");
  selection.report("rich", { kind: "displayable", result: 1.3 });
  assert.deepEqual(shown, ["a:1:first", "rich:1.3:richer"], "and swaps once it does");
}

{
  const { selection, shown } = rankedSetup({ a: { rank: 2 }, b: { rank: 1 } }, "b");
  selection.report("b", { kind: "displayable", result: 1 });
  selection.report("a", { kind: "displayable", result: 2 });
  assert.deepEqual(shown, ["b:1:explore"], "a held pick shows instead of the top result");
  selection.report("a", { kind: "displayable", result: 3 });
  assert.deepEqual(shown, ["b:1:explore"], "and rank upgrades stay off while it shows");
  selection.release();
  assert.deepEqual(shown, ["b:1:explore", "a:3:switch-back"], "until the listener switches back");
}

{
  const hidden = new Set<string>();
  const { selection, shown, advance } = rankedSetup({ a: { rank: 2 }, b: { rank: 1 }, slow: { rank: 3 } }, "b", {
    hidden,
  });
  selection.report("b", { kind: "displayable", result: 1 });
  selection.report("a", { kind: "displayable", result: 2 });
  advance(1000);
  hidden.add("b");
  selection.rescore();
  assert.deepEqual(shown, ["b:1:explore", "a:2:invalidated"], "a hold cannot keep hidden lyrics on screen");
}

{
  const penalized = new Set<string>();
  const { selection, shown } = rankedSetup({ a: { rank: 2 }, b: { rank: 1 } }, "b", { penalized });
  selection.report("b", { kind: "displayable", result: 1 });
  selection.report("a", { kind: "displayable", result: 2 });
  penalized.add("b");
  penalized.add("a");
  selection.rescore();
  assert.equal(selection.holding, true, "the YouTube check cannot break a hold when both results fail");
  penalized.delete("a");
  selection.rescore();
  assert.deepEqual(shown, ["b:1:explore", "a:2:upgrade"], "a held pick that fails the YouTube check is let go");
}

{
  const { selection, shown, advance, startLine } = rankedSetup({ a: { rank: 1 }, pin: { rank: 0 } }, undefined, {
    tiers: { pin: 2 },
  });
  selection.report("a", { kind: "displayable", result: 1 });
  advance(2000);
  startLine();
  selection.report("pin", { kind: "displayable", result: 0 });
  assert.deepEqual(
    shown,
    ["a:1:first", "pin:0:pinned"],
    "a pinned source that answers after the first line still swaps in"
  );
}

console.log("selection self-check passed");
