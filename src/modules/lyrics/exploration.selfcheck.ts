import { strict as assert } from "node:assert";
import {
  decideExploration,
  type ExplorationPlan,
  type ExploreCandidate,
  epsilonFor,
  mayExplore,
  planExploration,
  scoreBounds,
} from "@modules/lyrics/exploration";
import type { Confidence } from "@modules/lyrics/ranking";

function plan(coin: number, overrides: Partial<ExplorationPlan> = {}): ExplorationPlan {
  return {
    videoId: "v",
    epoch: 1,
    coin,
    propensity: 1,
    pinned: false,
    capped: false,
    held: null,
    blacklist: new Set(),
    dryRun: true,
    ...overrides,
  };
}

function candidate(id: string, overrides: Partial<ExploreCandidate> = {}): ExploreCandidate {
  return {
    id,
    fingerprint: `blf1:${id}`,
    prior: 0.5,
    syncRank: 1,
    lineCount: 40,
    mismatch: 0,
    hidden: false,
    downvoted: false,
    voteCount: 0,
    effectiveScore: 0,
    ...overrides,
    // Equal weights unless a check says otherwise: the effective count is the raw one.
    effectiveVotes: overrides.effectiveVotes ?? overrides.voteCount ?? 0,
  };
}

/** A line sync with plenty of good votes, the case a richer sync type used to get stuck behind. */
const top = { ...candidate("top", { voteCount: 40, effectiveScore: 0.9 }), confidence: "high" as Confidence };

// -- Score bounds --------------------------

assert.deepEqual(scoreBounds(0, 0), { lower: -1, upper: 1 }, "no votes: nothing is known");
{
  const few = scoreBounds(1, 3);
  const many = scoreBounds(1, 30);
  assert.ok(few.lower < many.lower, "more upvotes raise the lower bound");
  assert.ok(many.upper <= 1 && few.lower >= -1, "bounds stay in [-1, 1]");
  const mixed = scoreBounds(0.2, 10);
  assert.ok(mixed.lower < 0.2 && mixed.upper > 0.2, "bounds straddle the score");
}
assert.deepEqual(scoreBounds(Number.NaN, Number.NaN), { lower: -1, upper: 1 }, "bad numbers count as no votes");

// -- Settling --------------------------

{
  const fresh = candidate("same", { voteCount: 4, effectiveScore: -1 });
  const decision = decideExploration(plan(0), top, [top, fresh]);
  assert.equal(decision.kind, "show", "fewer than 5 votes never settles a candidate, however bad");
}
{
  const promising = candidate("same", { voteCount: 12, effectiveScore: 0.85 });
  const decision = decideExploration(plan(0), top, [top, promising]);
  assert.equal(decision.kind, "show", "regression: a well-liked challenger keeps being explored past 5 votes");
}
{
  const worse = candidate("same", { voteCount: 20, effectiveScore: 0 });
  const decision = decideExploration(plan(0), top, [top, worse]);
  assert.deepEqual(decision, { kind: "none", reason: "no-challenger" }, "a clearly worse challenger is settled");
}
{
  const worse = candidate("same", { voteCount: 20, effectiveScore: 0 });
  const held = plan(0, { held: { fingerprint: worse.fingerprint as string } });
  assert.equal(decideExploration(held, top, [top, worse]).kind, "none", "a held challenger stops once settled");
}

// -- YouTube check --------------------------

{
  const failing = candidate("same", { mismatch: 1 });
  assert.deepEqual(
    decideExploration(plan(0), top, [top, failing]),
    { kind: "none", reason: "no-challenger" },
    "a challenger failing the YouTube check is skipped while the top passes it"
  );
  const failingTop = { ...top, mismatch: 0.5 };
  assert.equal(
    decideExploration(plan(0), failingTop, [failingTop, failing]).kind,
    "show",
    "when the top fails the YouTube check too, the check is skipped"
  );
}

{
  // 20 votes at 0.6 settle against a 0.9 top, but not when one heavy voter makes them worth about 3.
  const evenly = candidate("same", { voteCount: 20, effectiveScore: 0.6 });
  const heavy = candidate("same", { voteCount: 20, effectiveVotes: 3, effectiveScore: 0.6 });
  assert.equal(decideExploration(plan(0), top, [top, evenly]).kind, "none", "evenly weighted votes settle it");
  assert.equal(decideExploration(plan(0), top, [top, heavy]).kind, "show", "the bounds use the effective vote count");
}

// -- ε --------------------------

{
  const same = candidate("same");
  assert.equal(epsilonFor(top, same), 0.01, "same sync type: ε by the top's confidence");
  const richer = candidate("word", { syncRank: 2 });
  assert.equal(epsilonFor(top, richer), 0.1, "richer with no votes: the richer floor");
  const pending = candidate("word", { syncRank: 2, fingerprint: null });
  assert.equal(epsilonFor(top, pending), 0.1, "richer and pending: the richer floor");
  const liked = candidate("word", { syncRank: 2, voteCount: 10, effectiveScore: 1 });
  const loved = candidate("word", { syncRank: 2, voteCount: 60, effectiveScore: 1 });
  const likedEpsilon = epsilonFor(top, liked);
  const lovedEpsilon = epsilonFor(top, loved);
  assert.ok(likedEpsilon > 0.1 && likedEpsilon < lovedEpsilon, "ε rises as the votes for a richer one firm up");
  assert.ok(lovedEpsilon <= 0.5, "ε tops out at 0.5");
  const disliked = candidate("word", { syncRank: 2, voteCount: 4, effectiveScore: -1 });
  assert.equal(epsilonFor(top, disliked), 0.1, "a disliked richer one stays at the floor");
  const weakTop = { ...candidate("weak", { voteCount: 3, effectiveScore: 0.1 }), confidence: "low" as Confidence };
  assert.ok(epsilonFor(weakTop, loved) <= 0.5, "a weak top does not push ε past the cap");
}
{
  const same = candidate("same");
  const richer = candidate("word", { syncRank: 2 });
  const coin = 0.05;
  assert.deepEqual(
    decideExploration(plan(coin), top, [top, same]),
    { kind: "none", reason: "coin" },
    "the same sync type needs the coin under the top's ε"
  );
  assert.deepEqual(
    decideExploration(plan(coin), top, [top, same, richer]),
    { kind: "show", id: "word", held: false },
    "only the candidates the coin allows are drawn from"
  );
  assert.deepEqual(
    decideExploration(plan(coin, { propensity: 0.25 }), top, [top, richer]),
    { kind: "none", reason: "coin" },
    "propensity scales the richer ε too"
  );
  assert.deepEqual(
    decideExploration(plan(coin, { capped: true }), top, [top, richer]),
    { kind: "none", reason: "cap" },
    "the daily cap still applies"
  );
  const heldAtCap = plan(coin, { capped: true, held: { fingerprint: richer.fingerprint as string } });
  assert.equal(mayExplore(heldAtCap), false);
  assert.deepEqual(decideExploration(heldAtCap, top, [top, richer]), { kind: "none", reason: "cap" });
  assert.deepEqual(
    decideExploration(plan(coin, { pinned: true }), top, [top, richer]),
    { kind: "none", reason: "pinned" },
    "pinned songs are never explored"
  );
}
{
  const loved = candidate("word", { syncRank: 2, voteCount: 60, effectiveScore: 1 });
  assert.equal(decideExploration(plan(0.3), top, [top, loved]).kind, "show", "a well-liked richer one gets a high ε");
}

// -- Waiting for a challenger --------------------------

assert.equal(mayExplore(plan(0.09)), true, "under the low ε, a pending challenger may be explored");
assert.equal(mayExplore(plan(0.2)), false, "pending challengers carry no votes, so never past the richer floor");
assert.equal(
  mayExplore(plan(0.2, { held: { fingerprint: "blf1:x" } })),
  true,
  "a held challenger is always waited for"
);

// -- Per-song storage --------------------------

{
  const local: Record<string, unknown> = { blyricsExploreSongs: { old: { epoch: 0, coin: 0.5 } } };
  Object.assign(globalThis, {
    chrome: {
      storage: {
        local: {
          get: async (key: string) => (key in local ? { [key]: local[key] } : {}),
          set: async (items: Record<string, unknown>) => {
            await Promise.resolve();
            Object.assign(local, structuredClone(items));
          },
          remove: async (key: string) => {
            delete local[key];
          },
        },
      },
    },
  });
  // Two songs planned at once, as on a fast skip, must not overwrite each other's coin.
  const [a, b] = await Promise.all([planExploration("a", false, true), planExploration("b", false, true)]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal((await planExploration("a", false, true)).coin, a.coin, "a replay keeps its coin");
  assert.equal((await planExploration("b", false, true)).coin, b.coin, "a song planned alongside keeps its coin");
  assert.equal("blyricsExploreSongs" in local, false, "the old shared map is dropped");
}

console.log("exploration self-check passed");
