import assert from "node:assert/strict";
import { createPercussion } from "@modules/ui/percussion";

const HZ_PER_BIN = 48_000 / 2048;
const BINS = Math.ceil(8000 / HZ_PER_BIN);
const FRAME_MS = 1000 / 60;

/** Which part of the spectrum an instrument fills, and how fast it dies away. */
const sounds: Record<string, (hz: number, age: number) => number> = {
  kick: (hz: number) => (hz < 130 ? 1 : hz < 4000 ? 0.15 : 0),
  bass: (hz: number) => (hz < 130 ? 1 : 0),
  snare: (hz: number) => (hz < 150 ? 0 : hz < 480 ? 0.3 : 0.12),
  boomyKick: (hz: number) => (hz < 130 ? 1 : hz < 4000 ? 0.009 : 0),
  hat: (hz: number) => (hz > 6500 ? 0.3 : 0),
  sharpKick: (hz: number, age: number) => (hz < 130 ? (age < 30 ? 0 : 1) : hz < 4000 ? 0.25 : 0),
};

/** Plays one sound on every beat over a held chord. Answers the furthest zoom after each. */
function play(
  pattern: { sound: string; level?: number }[],
  { gain = 1, beats = 24, frameMs = FRAME_MS, beatMs = 500 } = {}
) {
  const detect = createPercussion();
  const zooms: number[] = Array(beats).fill(0);
  for (let now = 0; now < beats * beatMs; now += frameMs) {
    const beat = Math.floor(now / beatMs);
    const { sound, level = 1 } = pattern[beat % pattern.length];
    const age = now - beat * beatMs;
    const envelope = Math.min(1, (age + frameMs) / 30) * Math.exp(-age / 90);
    const spectrum = Float32Array.from({ length: BINS }, (_, bin) => {
      const hz = bin * HZ_PER_BIN;
      const chord = hz > 200 && hz < 900 ? 0.08 : 0.004;
      return 20 * Math.log10(gain * 0.02 * (chord + level * envelope * sounds[sound](hz, age)));
    });
    zooms[beat] = Math.max(zooms[beat], detect(spectrum, HZ_PER_BIN, now));
  }
  // The first hits teach it how hard the song hits.
  return zooms.slice(8);
}
const lowest = (zooms: number[]) => Math.min(...zooms);
const highest = (zooms: number[]) => Math.max(...zooms);

const kicks = play([{ sound: "kick" }]);
assert.ok(lowest(kicks) > 0.9, `kicks zoom all the way: ${kicks}`);
assert.deepEqual(
  play([{ sound: "kick" }], { gain: 0.01 }).map(zoom => zoom.toFixed(3)),
  kicks.map(zoom => zoom.toFixed(3)),
  "a song 40 dB quieter zooms the same"
);
assert.ok(lowest(play([{ sound: "kick" }], { frameMs: 1000 / 30 })) > 0.5, "kicks count at 30 frames a second");
assert.ok(lowest(play([{ sound: "kick" }], { frameMs: 1000 / 144 })) > 0.9, "kicks count at 144 frames a second");

const boomy = play([{ sound: "boomyKick" }]);
assert.ok(lowest(boomy) > 0.75, `regression: a kick with a faint click still zooms: ${boomy}`);

const rapid = play([{ sound: "kick" }], { beatMs: 170, beats: 60, frameMs: 1000 / 30 }).slice(20);
assert.ok(lowest(rapid) > 0.5, `regression: rapid kicks do not drown each other out: ${rapid}`);

const mixed = play([{ sound: "kick" }, { sound: "kick", level: 0.3 }]);
const [hard, soft] = [mixed.filter((_, i) => i % 2 === 0), mixed.filter((_, i) => i % 2)];
assert.ok(lowest(hard) > 0.9 && highest(soft) < 0.4, `soft kicks barely move: ${soft}`);

const backbeat = play([{ sound: "kick" }, { sound: "snare" }]).filter((_, i) => i % 2);
assert.ok(lowest(backbeat) > 0.15 && highest(backbeat) <= 0.55, `snares zoom less than kicks: ${backbeat}`);

const sharp = play([{ sound: "sharpKick" }]);
assert.ok(lowest(sharp) > 0.8, `regression: a kick whose click comes before its lows is no snare: ${sharp}`);

assert.ok(highest(play([{ sound: "bass" }])) <= 0.25, "bass notes are no kicks");
assert.ok(highest(play([{ sound: "hat" }])) < 0.05, "hats do not zoom");
