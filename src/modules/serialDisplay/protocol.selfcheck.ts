import { strict as assert } from "node:assert";
import {
  createLineSplitter,
  encodeArtwork,
  encodeHello,
  encodeLyrics,
  encodeState,
  encodeTheme,
  encodeTrack,
  parseDeviceLine,
  resolveWant,
} from "@modules/serialDisplay/protocol";

const utf8 = new TextEncoder();

// -- What the host writes: the lines of the protocol's own example --------------------------
assert.equal(
  encodeHello("better-lyrics", "2.4.0", "k3f9x2"),
  '{"type":"hello","protocol":1,"app":"better-lyrics","version":"2.4.0","session":"k3f9x2"}'
);
assert.equal(
  encodeTrack({
    id: "dQw4w9WgXcQ",
    title: "Never Gonna Give You Up",
    artist: "Rick Astley",
    album: "Whenever You Need Somebody",
    durationMs: 213000.4,
  }),
  '{"type":"track","id":"dQw4w9WgXcQ","title":"Never Gonna Give You Up","artist":"Rick Astley","album":"Whenever You Need Somebody","duration":213000}'
);
assert.equal(
  encodeState({ id: "dQw4w9WgXcQ", playing: true, positionMs: 18250.3, rate: 1, volume: 70, muted: false }),
  '{"type":"state","id":"dQw4w9WgXcQ","playing":true,"position":18250,"rate":1,"volume":70,"muted":false}'
);
assert.equal(
  encodeState({ id: "a", playing: false, positionMs: -5, rate: Number.NaN, volume: null, muted: null }),
  '{"type":"state","id":"a","playing":false,"position":0,"rate":1}',
  "what is unknown is left out, and a time is never negative"
);
assert.equal(
  encodeTheme("Default", { "--blyrics-font-size": "48px" }),
  '{"type":"theme","name":"Default","vars":{"--blyrics-font-size":"48px"}}'
);

const block = encodeLyrics("dQw4w9WgXcQ", {
  status: "ok",
  sync: "word",
  source: "Better Lyrics",
  lines: [
    {
      start: 18800,
      end: 22100,
      text: "We're no strangers to love",
      words: [
        [18800, 420, "We're "],
        [19220, 310, "no "],
        [19530, 880, "strangers "],
        [20410, 300, "to "],
        [20710, 1390, "love"],
      ],
    },
    { start: 22100, end: 26000, text: "", instrumental: true, background: false },
  ],
});
assert.deepEqual(block, [
  '{"type":"lyrics","id":"dQw4w9WgXcQ","status":"ok","sync":"word","count":2,"source":"Better Lyrics"}',
  '{"type":"line","index":0,"start":18800,"end":22100,"text":"We\'re no strangers to love","words":[[18800,420,"We\'re "],[19220,310,"no "],[19530,880,"strangers "],[20410,300,"to "],[20710,1390,"love"]]}',
  '{"type":"line","index":1,"start":22100,"end":26000,"text":"","instrumental":true}',
  '{"type":"lyrics_end","id":"dQw4w9WgXcQ"}',
]);
assert.deepEqual(
  encodeLyrics("a", { status: "loading", sync: "word", lines: [{ start: 0, end: 0, text: "stale" }] }),
  ['{"type":"lyrics","id":"a","status":"loading","sync":"none","count":0}'],
  "only an ok block carries lines"
);

// A line too long for the wire gives up its words, then its decorations, then the end of its text.
const long = "word ".repeat(1200);
const words = long.split(" ").map((word, index): [number, number, string] => [index * 10, 10, `${word} `]);
for (const line of [
  { start: 0, end: 1, text: "short", words, translation: "kept" },
  { start: 0, end: 1, text: "short", romanization: long, translation: long },
  { start: 0, end: 1, text: "\u{1F3B5}".repeat(3000), translation: long },
]) {
  const encoded = encodeLyrics("a", { status: "ok", sync: "word", lines: [line] })[1];
  assert.ok(utf8.encode(encoded).length <= 8192, "every line stays under 8 KiB");
  const sent = JSON.parse(encoded);
  assert.ok(line.text.startsWith(sent.text) && sent.text.length > 0, "the text survives, cut short at worst");
  assert.equal(sent.words, undefined);
}
assert.equal(
  JSON.parse(
    encodeLyrics("a", {
      status: "ok",
      sync: "line",
      lines: [{ start: 0, end: 1, text: "short", words, translation: "kept" }],
    })[1]
  ).translation,
  "kept",
  "nothing is dropped that did not have to be"
);

// Artwork: the decoded chunks, in order, are the image file.
const bytes = Uint8Array.from({ length: 7000 }, (_, index) => (index * 31) % 256);
const [header, ...chunks] = encodeArtwork("a", "image/jpeg", { mime: "image/jpeg", width: 480, height: 270, bytes });
assert.equal(header, '{"type":"artwork","id":"a","mime":"image/jpeg","width":480,"height":270,"size":7000,"chunks":3}');
const decoded = chunks.flatMap((chunk, index) => {
  const message = JSON.parse(chunk);
  assert.deepEqual([message.type, message.seq], ["artwork_chunk", index]);
  return Array.from(atob(message.data), character => character.charCodeAt(0));
});
assert.deepEqual(Uint8Array.from(decoded), bytes);
assert.deepEqual(encodeArtwork("a", "image/png", null), [
  '{"type":"artwork","id":"a","mime":"image/png","size":0,"chunks":0}',
]);

// -- What the host reads --------------------------
for (const noise of [
  "",
  "   ",
  "boot: ok",
  "[1,2]",
  '{"type":"hel',
  '{"type":"later"}',
  "null",
  '{"type":"command"}',
]) {
  assert.equal(parseDeviceLine(noise), null, `"${noise}" is skipped`);
}
assert.deepEqual(parseDeviceLine(' {"type":"ping","extra":1}\r'), { type: "ping" });
assert.deepEqual(
  parseDeviceLine(
    '{"type":"hello","protocol":1,"device":"Desk display","firmware":"1.0.0","session":"k3f9x2","screen":{"width":800,"height":480},"want":{"lyrics":"words","theme":true,"artwork":{"size":480,"mime":"image/jpeg"}}}'
  ),
  {
    type: "hello",
    device: "Desk display",
    firmware: "1.0.0",
    session: "k3f9x2",
    want: { lyrics: "words", artwork: { size: 480, mime: "image/jpeg" }, theme: true },
  }
);
assert.deepEqual(
  parseDeviceLine('{"type":"hello","session":""}'),
  { type: "hello", device: "", firmware: "", session: null, want: { lyrics: "lines", artwork: null, theme: false } },
  "an unsolicited hello has no session, and a device that asks for nothing gets the defaults"
);
assert.deepEqual(resolveWant({ lyrics: "everything", artwork: { size: 99999, mime: "text/html" }, theme: "yes" }), {
  lyrics: "lines",
  artwork: { size: 2048, mime: "image/jpeg" },
  theme: false,
});
assert.deepEqual(parseDeviceLine('{"type":"command","action":"volume","delta":-4}'), {
  type: "command",
  command: { action: "volume", delta: -4 },
});
assert.deepEqual(parseDeviceLine('{"type":"command","action":"seek","position":42000,"delta":5}'), {
  type: "command",
  command: { action: "seek", position: 42000 },
});
for (const broken of [
  '{"action":"volume"}',
  '{"action":"volume","value":"loud"}',
  '{"action":"seek"}',
  '{"action":"eject"}',
]) {
  assert.equal(parseDeviceLine(`{"type":"command",${broken.slice(1)}`), null, `${broken} is not a command`);
}

// Lines arrive in pieces, and one that never ends is dropped without being kept.
const split = createLineSplitter(16);
assert.deepEqual(split('{"a":1}\n{"b"'), ['{"a":1}']);
assert.deepEqual(split(":2}\r\n\n"), ['{"b":2}\r', ""]);
assert.deepEqual(split("0123456789"), []);
assert.deepEqual(split("0123456789"), []);
assert.deepEqual(split('tail\n{"c":3}\n'), ['{"c":3}'], "the rest of an over-long line goes with it");

console.log("serial display protocol selfcheck passed");
