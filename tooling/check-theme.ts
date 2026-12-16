import assert from "node:assert/strict";
import { parseThemeConfig } from "@braccato/core/themeSettings";
import { compileWithDetails } from "rics";
import { compileTheme } from "../src/core/lyricsTheme/compile";
import { initSync } from "../theme-compiler/pkg/lyrics_theme.js";
import { readFileSync } from "node:fs";

initSync({ module: readFileSync(new URL("../theme-compiler/pkg/lyrics_theme_bg.wasm", import.meta.url)) });

const legacy = '/* @lyrics { } */ svg line { content: "@lyrics"; stroke: red; }';
assert.equal(compileTheme(legacy).css, compileWithDetails(legacy).css);

const source =
  legacy +
  `
$accent: #ff9094;
@lyrics {
  scroll { below { duration: calc(800ms + abs(line.distance) * 15ms); } }
  line { opacity: clamp(1 - abs(line.distance) * 0.4, 0.2, 1); }
  line:active { color: $accent; }
  word {
    letter-wave: false;
    animation: bounce;
    scale: 1 + sin(word.progress * pi) * 0.08;
  }
  syllable { font-weight: 500 + expression.intensity * 400; }
  @keyframes bounce {
    12% { translate-y: -0.15em; scale: 1.12; easing: ease-out; }
  }
}
`;
const { css, errors } = compileTheme(source);
assert.deepEqual(errors, []);
assert.deepEqual(
  parseThemeConfig(css),
  new Map([
    ["blyrics-letter-wave", "false"],
    ["blyrics-line-scroll-below-duration", "calc(800ms + var(--blyrics-line-scroll-abs-relative-index) * 15ms)"],
  ])
);
assert.match(css, /--blyrics-line-opacity-before: 1 0.6 0.2;/);
assert.match(css, /--blyrics-lyric-active-color: #ff9094;/);
assert.match(css, /transform: translateY\(-0.15em\) scale\(1.12\);/);
assert.match(css, /50% \{\s*transform: scale\(1.08\);/);
assert.match(css, /--blyrics-syllable-animation: [\w-]+ expression\(intensity\);/);
assert.match(css, /50% \{\s*font-weight: 700;/);

const typo = source.replace("letter-wave", "leter-wave");
assert.equal(compileTheme(typo).errors[0].start?.offset, typo.indexOf("leter-wave"));
const after = source + ".another {";
assert.equal(compileTheme(after).errors[0].start?.offset, after.lastIndexOf("{"));
assert.match(compileTheme("@lyrics { word { scale: 1 / word.progress; } }").errors[0].message, /out of range/);
assert.match(compileTheme("@lyrics { word { scale: 1 + line.progress; } }").errors[0].message, /word\.progress/);
assert.match(compileTheme("@lyrics { word { scale: word.progress + 1px; } }").errors[0].message, /units/);
assert.match(compileTheme("@lyrics { word { animation: missing; } }").errors[0].message, /missing/);

const unicode = "/* 🎵 مرحبا */ @lyrics { line { font-wieght: 400; } word { wobbel: false; } }";
const issues = compileTheme(unicode).errors;
assert.equal(issues.length, 2);
const fix = issues[0].report;
assert.ok(fix);
assert.equal(unicode.slice(fix.from, fix.to), "font-wieght");
assert.equal(fix.replacement, "font-weight");
assert.equal(issues[1].report?.replacement, "wobble");
const repeated = compileTheme("@lyrics { line { scale: 1; scale: 2; } }").errors[0].report;
assert.equal(repeated?.related.length, 1);

const { resolveSettings, sourceSync, instrumentalFilter } = await import("../src/core/lyricsTheme/state");
const scoped = compileTheme(`
@lyrics {
  word { letter-wave: false; highlight { lead: 0.1; duration: 1.6; } }
  when richsync and playing {
    word { letter-wave: long; highlight { progress: word.progress; } }
  }
  when paused { panel { disable-richsync: true; } }
  when none { panel { passive-scroll-enabled: false; } }
  when fullscreen {
    panel { hide-instrumental-only: true; }
    scroll { below { duration: calc(800ms + abs(line.distance) * 20ms); easing: ease-out; } }
    when richsync { word { letter-wave: true; } }
  }
}`);
assert.deepEqual(scoped.errors, []);
const state = { sync: "richsync" as const, playing: true, fullscreen: false };
const windowed = resolveSettings(scoped.css, state);
assert.equal(parseThemeConfig(windowed).get("blyrics-letter-wave"), "long");
assert.equal(parseThemeConfig(windowed).get("blyrics-swipe-lead-ratio"), "0");
const full = resolveSettings(windowed, { ...state, fullscreen: true });
assert.equal(parseThemeConfig(full).get("blyrics-letter-wave"), "true");
assert.equal(
  parseThemeConfig(full).get("blyrics-line-scroll-below-duration"),
  "calc(800ms + var(--blyrics-line-scroll-abs-relative-index) * 20ms)"
);
assert.equal(resolveSettings(full, state), windowed, "PiP can resolve the opener's active sheet again");
const paused = parseThemeConfig(resolveSettings(full, { ...state, playing: false }));
assert.equal(paused.get("blyrics-letter-wave"), "false");
assert.equal(paused.get("blyrics-disable-richsync"), "true");
assert.equal(paused.get("blyrics-swipe-duration-ratio"), "1.6");
assert.ok(!paused.has("blyrics-line-scroll-below-duration"));
assert.equal(
  parseThemeConfig(resolveSettings(full + "\n/* blyrics-letter-wave = false; */", { ...state, fullscreen: true })).get(
    "blyrics-letter-wave"
  ),
  "false"
);
const line = { words: "Test", durationMs: 3000, startTimeMs: 0 };
assert.equal(sourceSync([{ ...line, parts: [line] }]), "richsync");
assert.equal(sourceSync([{ ...line, startTimeMs: 300 }]), "synced");
assert.equal(sourceSync([{ ...line, isInstrumental: true, parts: [line] }]), "none");
assert.deepEqual(instrumentalFilter(scoped.css, true, false), new Set());
assert.deepEqual(instrumentalFilter(scoped.css, true, true), new Set(["richsync", "synced", "none"]));
