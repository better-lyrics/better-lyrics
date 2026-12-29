import { strict as assert } from "node:assert";
import {
  clamp01,
  easeOutCubic,
  interpolate,
  isPlayheadJump,
  lyricTime,
  nextPaintDelay,
  pctFromClientX,
  type PlaybackSnapshot,
} from "@modules/ui/playerControls/playhead";

const base: PlaybackSnapshot = {
  currentTimeS: 84,
  durationS: 222,
  playbackRate: 1,
  isPlaying: true,
  wallTime: 1000,
};

assert.equal(interpolate(null, 5000), 0, "no snapshot yields 0");
assert.equal(interpolate(base, 1000), 84, "at the snapshot wall time it equals currentTimeS");
assert.equal(interpolate(base, 3000), 86, "playing advances by elapsed wall seconds");
assert.equal(interpolate({ ...base, isPlaying: false }, 9000), 84, "paused does not advance");
assert.equal(interpolate({ ...base, playbackRate: 2 }, 2000), 86, "advance scales by playbackRate");
assert.equal(interpolate({ ...base, currentTimeS: 221 }, 61000), 222, "interpolation clamps to duration");

assert.equal(lyricTime({ ...base, durationS: 0 }, 3000), 86, "lyrics advance with unknown duration");
assert.equal(lyricTime(base, 995), 84, "clock skew does not rewind the lyric");
assert.equal(lyricTime({ ...base, playbackRate: 1.5 }, 3000), 87);
assert.equal(lyricTime({ ...base, isPlaying: false }, 3000), 84);
assert.equal(lyricTime(base, 999000), 222);
assert.equal(lyricTime({ ...base, currentTimeS: 0 }, 1025, 5000), null, "ignore a playing zero before interpolation");

assert.equal(nextPaintDelay(10, 100, 2, 200, false), 125, "wake at the next half step");
assert.equal(nextPaintDelay(10.75, 100, 1, 1, false), 250, "elapsed label can change first");
assert.equal(nextPaintDelay(10.5, 100.625, 1, 1, true), 125, "remaining label can change first");
assert.equal(nextPaintDelay(10, 100, 1, 10, true), 0, "remaining changes immediately after a whole second");
assert.equal(nextPaintDelay(100, 100, 1, 20, false), Infinity);
assert.equal(nextPaintDelay(0, 0, 1, 20, false), Infinity);
assert.equal(nextPaintDelay(1, 100, 0, 20, false), Infinity);

const longTrack = { ...base, currentTimeS: 10, durationS: 3600 };
const sleepMs = nextPaintDelay(10, 3600, 1, 400, false);
assert.equal(sleepMs, 1000);
assert.equal(isPlayheadJump(10, 11, longTrack, longTrack.wallTime + sleepMs), false, "normal playback after sleep");
assert.equal(isPlayheadJump(10, 11, { ...longTrack, playbackRate: 2 }, longTrack.wallTime + 500), false);
assert.equal(isPlayheadJump(10, 14, longTrack, longTrack.wallTime + sleepMs), true, "forward seek while asleep");
assert.equal(isPlayheadJump(10, 8, longTrack, longTrack.wallTime + sleepMs), true, "backward seek while asleep");
assert.equal(isPlayheadJump(10, 11, { ...longTrack, isPlaying: false }, longTrack.wallTime + sleepMs), true);
assert.equal(isPlayheadJump(10, 11, null, longTrack.wallTime + sleepMs), true);

assert.equal(easeOutCubic(0), 0, "ease starts at 0");
assert.equal(easeOutCubic(1), 1, "ease ends at 1");
assert.ok(easeOutCubic(0.5) > 0.5, "ease is front-loaded");

assert.equal(clamp01(-1), 0, "clamp floor");
assert.equal(clamp01(2), 1, "clamp ceil");
assert.equal(clamp01(0.4), 0.4, "clamp passes through");

assert.equal(pctFromClientX(100, 200, 150), 0.25, "midpoint math");
assert.equal(pctFromClientX(100, 200, 50), 0, "left of bar clamps to 0");
assert.equal(pctFromClientX(100, 200, 400), 1, "right of bar clamps to 1");

console.log("playhead selfcheck passed");
