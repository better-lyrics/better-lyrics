import { strict as assert } from "node:assert";
import { coverRenditions, pickRendition } from "@modules/ui/coverRenditions";

const base = "https://mvod.example/a/P1_default.m3u8";
const stream = (size: number, codecs: string, bandwidth: number, name: string, range = "SDR") =>
  `#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,_AVG-BANDWIDTH=1,BANDWIDTH=${bandwidth},VIDEO-RANGE=${range},CODECS="${codecs}",RESOLUTION=${size}x${size}\n${name}.m3u8`;
const hevc = "hvc1.2.20000000.H150.B0";
const playlist = [
  "#EXTM3U",
  `#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=9,CODECS="avc1.64001f",RESOLUTION=960x960,URI="iframes.m3u8"`,
  stream(1080, "avc1.640020", 3_000_000, "low1080"),
  stream(768, "avc1.64001f", 2_000_000, "https://mvod.example/b/768"),
  stream(1080, "avc1.640020", 6_000_000, "high1080"),
  stream(486, "avc1.64001f", 1_500_000, "486"),
  stream(960, hevc, 2_800_000, "hevc960"),
  stream(960, "avc1.64001f", 9_000_000, "pq960", "PQ"),
  stream(2160, hevc, 21_000_000, "P1_2160"),
].join("\n");
const largest = "https://mvod.example/elsewhere/P1_2160-.mp4";

const sizes = coverRenditions(playlist, base, largest, () => true);
assert.deepEqual(sizes, [
  { url: "https://mvod.example/a/486-.mp4", size: 486 },
  { url: "https://mvod.example/b/768-.mp4", size: 768 },
  { url: "https://mvod.example/a/high1080-.mp4", size: 1080 },
  { url: largest, size: 2160 },
]);
assert.equal(pickRendition(sizes, 0)?.size, 486, "only for the background");
assert.equal(pickRendition(sizes, 300)?.size, 768, "486 is too compressed to show");
assert.equal(pickRendition(sizes, 480)?.size, 768);
assert.equal(pickRendition(sizes, 600)?.size, 1080, "768 has pixels enough, but looks softer");
assert.equal(pickRendition(sizes, 800)?.size, 2160);
assert.equal(pickRendition(sizes, 5000)?.size, 2160);
assert.equal(pickRendition([], 400), undefined);

assert.deepEqual(
  coverRenditions(playlist, base, "https://mvod.example/a/other-.mp4", () => true),
  [],
  "file names that don't follow the playlist"
);
assert.deepEqual(
  coverRenditions(playlist, base, largest, codecs => !codecs.startsWith("hvc1")),
  [],
  "a browser that can't play the cover itself"
);
assert.deepEqual(
  coverRenditions("<html>", base, largest, () => true),
  []
);
