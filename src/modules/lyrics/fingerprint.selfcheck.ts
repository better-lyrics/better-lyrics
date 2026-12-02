import { strict as assert } from "node:assert";
import { canonicalForm, canonicalJson, fingerprintLyrics } from "@modules/lyrics/fingerprint";
import type { Lyric } from "@modules/lyrics/providers/shared";

// Test vectors for the blf1 spec. The expected digests were computed with `sha256sum` over the
// canonical strings written out below, not by running this module.
const lyrics: Lyric[] = [
  {
    startTimeMs: 1234,
    words: "  Café   au\tlait ",
    durationMs: 900,
    key: "L1",
    agent: "v1",
    translations: { en: "Coffee with milk" },
    romanization: "kafe o le",
    parts: [
      { startTimeMs: 1234, words: "Café ", durationMs: 300 },
      { startTimeMs: 1236, words: " ", durationMs: 0 },
      { startTimeMs: 1555, words: "au  lait", durationMs: 300 },
      { startTimeMs: 1801, words: "(oui)", durationMs: 200, isBackground: true },
    ],
  },
  { startTimeMs: 2000, words: " ", durationMs: 0 },
  { startTimeMs: 2500, words: "Instrumental", durationMs: 5000, isInstrumental: true },
  { startTimeMs: 9995, words: "Fin", durationMs: 100, parts: [{ startTimeMs: 9995, words: "Fin", durationMs: 100 }] },
];

const syllableCanonical =
  '{"lines":[{"bg":[[1800,"(oui)"]],"s":1230,"t":"Café au lait","w":[[1230,"Café "],[1560,"au lait"]]},' +
  '{"s":10000,"t":"Fin","w":[[10000,"Fin"]]}],"sync":"syllable"}';

assert.equal(
  canonicalJson(canonicalForm("syllable", lyrics)),
  syllableCanonical,
  "the canonical form rounds to 10 ms, normalises text, and drops excluded fields and empty lines"
);

const syllable = await fingerprintLyrics("syllable", lyrics);
assert.deepEqual(
  syllable,
  {
    id: "blf1:8449c3d4e042a36f9da652b6e0797658bb5e02d0afd253ae9126e1f5808ff347",
    syncType: "syllable",
    lineCount: 2,
  },
  "syllable test vector"
);

const unsynced = await fingerprintLyrics("unsynced", lyrics);
assert.equal(
  unsynced.id,
  "blf1:94dee588bb76564bc71947d24fc47918420af536acf51dfdbf90975a8dc03cd1",
  "unsynced test vector leaves out timing and parts"
);

console.log("fingerprint self-check passed");
