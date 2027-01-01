import { strict as assert } from "node:assert";
import type { Lyric, LyricPart } from "@braccato/core";
import { buildLyricsBlock, type LyricsBlockOptions } from "@modules/serialDisplay/lyricsBlock";

// Parts as the TTML parser leaves them: the whitespace between two spans is a part of its own, and
// background vocals carry the number of their group.
const lead = (startTimeMs: number, durationMs: number, words: string): LyricPart => ({
  startTimeMs,
  durationMs,
  words,
  isBackground: false,
});
const gap = (startTimeMs: number): LyricPart => ({ startTimeMs, durationMs: 0, words: " ", isBackground: false });
const backing = (startTimeMs: number, durationMs: number, words: string, backgroundGroup = 0): LyricPart => ({
  startTimeMs,
  durationMs,
  words,
  isBackground: true,
  backgroundGroup,
});

// Out of order on purpose: the second line of the song comes first.
const lyrics: Lyric[] = [
  {
    startTimeMs: 5000,
    durationMs: 3600,
    words: "Second line starts",
    parts: [lead(5000, 485, "Second"), gap(5485), lead(5527, 323, "line"), gap(5850), lead(5878, 485, "starts")],
  },
  {
    // Ends at 5600, after the line above has started. Its echo begins over the lead, which ends at
    // 5172, and runs past it. Nothing separates the echo from the last lead word in the source.
    startTimeMs: 2000,
    durationMs: 3600,
    words: "First voice here(echo)",
    parts: [
      lead(2000, 398, "First"),
      gap(2398),
      lead(2432, 398, "voice"),
      gap(2830),
      lead(4854, 318, "here"),
      backing(4300, 1196, "(echo)"),
    ],
  },
  {
    startTimeMs: 16000,
    durationMs: 3500,
    words: "Then together (together) (now)",
    agent: "v1000",
    parts: [
      lead(16000, 335, "Then"),
      gap(16335),
      lead(18273, 669, "together"),
      gap(18942),
      backing(17000, 1104, "(together)", 0),
      backing(18300, 1104, "(now)", 1),
    ],
  },
  { startTimeMs: 20000, durationMs: 4000, words: "", parts: [], isInstrumental: true },
  { startTimeMs: 24600, durationMs: 0, words: "  A line  without an end " },
  { startTimeMs: 27500, durationMs: 0, words: "The last line" },
];

const options: LyricsBlockOptions = {
  words: true,
  offsetMs: 0,
  trackDurationMs: 33000,
  source: "Better Lyrics",
  isRtl: text => /[\u0590-\u08ff]/.test(text),
};

const block = buildLyricsBlock(
  lyrics,
  { 0: { translation: " Deuxième ligne " }, 5: { romanization: "last" } },
  options
);

assert.equal(block.sync, "word");
assert.deepEqual(block.lines, [
  {
    start: 2000,
    end: 5600,
    text: "First voice here (echo)",
    words: [
      [2000, 398, "First "],
      [2432, 398, "voice "],
      [4854, 318, "here "],
      [4300, 1196, "(echo)", 1],
    ],
    translation: undefined,
    romanization: undefined,
    agent: undefined,
    background: undefined,
    instrumental: undefined,
    rtl: undefined,
  },
  {
    start: 5000,
    end: 8600,
    text: "Second line starts",
    words: [
      [5000, 485, "Second "],
      [5527, 323, "line "],
      [5878, 485, "starts"],
    ],
    translation: "Deuxième ligne",
    romanization: undefined,
    agent: undefined,
    background: undefined,
    instrumental: undefined,
    rtl: undefined,
  },
  {
    start: 16000,
    end: 19500,
    text: "Then together (together) (now)",
    words: [
      [16000, 335, "Then "],
      [18273, 669, "together "],
      [17000, 1104, "(together) ", 1],
      [18300, 1104, "(now)", 2],
    ],
    translation: undefined,
    romanization: undefined,
    agent: "v1000",
    background: undefined,
    instrumental: undefined,
    rtl: undefined,
  },
  {
    start: 20000,
    end: 24000,
    text: "",
    words: undefined,
    translation: undefined,
    romanization: undefined,
    agent: undefined,
    background: undefined,
    instrumental: true,
    rtl: undefined,
  },
  {
    start: 24600,
    end: 27500,
    text: "A line without an end",
    words: undefined,
    translation: undefined,
    romanization: undefined,
    agent: undefined,
    background: undefined,
    instrumental: undefined,
    rtl: undefined,
  },
  {
    start: 27500,
    end: 33000,
    text: "The last line",
    words: undefined,
    translation: undefined,
    romanization: "last",
    agent: undefined,
    background: undefined,
    instrumental: undefined,
    rtl: undefined,
  },
]);

// What the protocol promises a device, whatever the lyrics look like.
for (const line of block.lines) {
  if (line.words) assert.equal(line.words.map(word => word[2]).join(""), line.text, "the words join into the line");
}
assert.ok(block.lines[1].start < block.lines[0].end, "a line that starts before the last one ended stays whole");
const echo = block.lines[0].words?.[3];
const here = block.lines[0].words?.[2];
assert.ok(echo && here && echo[0] < here[0] + here[1], "a background vocal can begin under the lead");
assert.ok(echo && here && echo[0] + echo[1] > here[0] + here[1], "and outlast it without being cut");

// A device that asked for lines gets the same lines and times, without the words.
const plain = buildLyricsBlock(lyrics, {}, { ...options, words: false });
assert.equal(plain.sync, "line");
assert.deepEqual(
  plain.lines.map(line => [line.start, line.end, line.text, line.words]),
  block.lines.map(line => [line.start, line.end, line.text, undefined])
);

// The listener's sync offset moves every time and leaves the durations alone.
const later = buildLyricsBlock(lyrics, {}, { ...options, offsetMs: 250 });
assert.deepEqual(
  later.lines.map(line => [line.start, line.end, line.words?.map(word => [word[0], word[1]])]),
  block.lines.map(line => [line.start + 250, line.end + 250, line.words?.map(word => [word[0] + 250, word[1]])])
);

// Unsynced lyrics keep their order, carry no times, and a line in another direction says so.
const unsynced = buildLyricsBlock(
  [
    { startTimeMs: 0, durationMs: 0, words: "One" },
    { startTimeMs: 0, durationMs: 0, words: "שתיים" },
    { startTimeMs: 0, durationMs: 0, words: "Three" },
  ],
  {},
  options
);
assert.equal(unsynced.sync, "none");
assert.equal(unsynced.rtl, false);
assert.deepEqual(
  unsynced.lines.map(line => [line.start, line.end, line.text, line.rtl]),
  [
    [0, 0, "One", undefined],
    [0, 0, "שתיים", true],
    [0, 0, "Three", undefined],
  ]
);

// A line sung entirely in the background is marked as a whole.
const aside = buildLyricsBlock(
  [{ startTimeMs: 1000, durationMs: 900, words: "(ooh)", parts: [backing(1000, 900, "(ooh)")] }],
  {},
  options
);
assert.deepEqual(aside.lines[0].words, [[1000, 900, "(ooh)", 1]]);
assert.equal(aside.lines[0].background, true);

console.log("serial display lyrics selfcheck passed");
