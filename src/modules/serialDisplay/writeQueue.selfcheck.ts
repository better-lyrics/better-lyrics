import { strict as assert } from "node:assert";
import { createWriteQueue, type WriteQueue } from "@modules/serialDisplay/writeQueue";

function drain(queue: WriteQueue, now: number): string[] {
  const written: string[] = [];
  for (let step = queue.next(now); step && step.kind !== "wait"; step = queue.next(now)) {
    written.push(step.kind === "state" ? "state" : step.line);
  }
  return written;
}

// -- Order: what a device needs first goes first, whatever order it was queued in --------------------------
const queue = createWriteQueue();
queue.setArtwork("a", ["ignored: no track is queued yet"]);
queue.setTrack("a", "track a");
queue.setArtwork("a", ["art a", "art a 0", "art a 1"]);
queue.setLyrics("a", ["lyrics a", "line a 0", "line a 1", "end a"]);
queue.setTheme("theme");
queue.requestState();
queue.pushControl("hello");
assert.equal(queue.next(0)?.kind, "line");
assert.deepEqual(drain(queue, 0), [
  "track a",
  "state",
  "theme",
  "lyrics a",
  "line a 0",
  "line a 1",
  "end a",
  "art a",
  "art a 0",
  "art a 1",
]);
assert.equal(queue.next(0), null);

// -- A newer message replaces the unsent older one of its kind --------------------------
queue.setLyrics("a", ["lyrics a", "line a 0", "line a 1", "end a"]);
assert.deepEqual(queue.next(1000), { kind: "line", line: "lyrics a" });
queue.setLyrics("a", ["lyrics a, better", "end a"]);
assert.deepEqual(drain(queue, 1000), ["lyrics a, better", "end a"], "a block restarts from its header");

// The same track told again keeps what is queued for it. Another track voids it.
queue.setLyrics("a", ["lyrics a", "end a"]);
queue.setArtwork("a", ["art a"]);
queue.setTrack("a", "track a, with its album");
assert.deepEqual(drain(queue, 2000), ["track a, with its album", "lyrics a", "end a", "art a"]);
queue.setLyrics("a", ["lyrics a", "end a"]);
queue.setArtwork("a", ["art a"]);
queue.setTrack("b", "track b");
queue.setLyrics("a", ["late lyrics for a"]);
assert.deepEqual(drain(queue, 3000), ["track b"], "nothing of the previous track follows the next one");

// -- State: however often it is asked for, about ten a second are written --------------------------
const busy = createWriteQueue();
busy.setTrack("a", "track");
assert.deepEqual(drain(busy, 9000), ["track"]);
const stamps: number[] = [];
let waits = 0;
for (let now = 10000; now < 15000; now++) {
  busy.requestState();
  busy.requestState();
  const step = busy.next(now);
  if (step?.kind === "state") stamps.push(now);
  else if (step?.kind === "wait" && step.ms > 0 && step.ms <= 100) waits++;
  else assert.fail(`an unwritten state must say how long to wait, got ${JSON.stringify(step)}`);
}
for (const start of stamps) {
  const inWindow = stamps.filter(stamp => stamp >= start && stamp < start + 1000).length;
  assert.ok(inWindow <= 12, `${inWindow} states in one second`);
}
assert.ok(stamps.length >= 49 && waits > 4000, "and the rest are folded into the next one, not queued");

// A ping is answered at once even when the budget is spent, but not twice in a row.
assert.equal(busy.next(15000)?.kind, "state");
busy.requestState();
assert.equal(busy.next(15001)?.kind, "wait");
busy.requestState(true);
assert.equal(busy.next(15001)?.kind, "state", "an urgent state does not wait");
busy.requestState(true);
assert.equal(busy.next(15002)?.kind, "wait", "a flood of pings is limited too");

// Lower priorities keep flowing while a state waits its turn. The first state of another track never waits.
busy.setTrack("a", "track, told again");
busy.setLyrics("a", ["lyrics"]);
assert.deepEqual(drain(busy, 15003), ["track, told again", "lyrics"]);
busy.setTrack("b", "next track");
assert.deepEqual(drain(busy, 15004), ["next track", "state"]);
busy.requestState();
busy.clear();
assert.equal(busy.next(20000), null, "a cleared queue is empty");

// Control lines are bounded and repeated ones collapse.
const control = createWriteQueue();
for (let index = 0; index < 20; index++) control.pushControl("pong");
assert.deepEqual(drain(control, 0), ["pong"]);
for (let index = 0; index < 20; index++) control.pushControl(`hello ${index}`);
assert.equal(drain(control, 0).length, 8);

console.log("serial display write queue selfcheck passed");
