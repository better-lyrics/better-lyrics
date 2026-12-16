import assert from "node:assert/strict";
import { parseThemeConfig } from "@braccato/core/themeSettings";
import { compileWithDetails } from "rics";
import { DEFAULT_THEME_FILE, compileForPlayback, editableTheme } from "../src/core/lyricsTheme/defaults";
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
    long-wrap-threshold: 10;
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
    ["blyrics-long-word-wrap-threshold", "10"],
    ["blyrics-line-scroll-below-duration", "calc(800ms + var(--blyrics-line-scroll-abs-relative-index) * 15ms)"],
  ])
);
assert.match(css, /--blyrics-line-opacity-before: 1 0.6 0.2;/);
assert.match(css, /--blyrics-lyric-active-color: #ff9094;/);
assert.match(css, /transform: translateY\(-0.15em\) scale\(1.12\);/);
assert.match(css, /50% \{\s*transform: scale\(1.08\);/);
assert.match(css, /--blyrics-syllable-animation: [\w-]+ expression\(intensity\);/);
assert.match(css, /50% \{\s*font-weight: 700;/);

const typo = source.replace("long-wrap-threshold", "long-wrap-threshol");
assert.equal(compileTheme(typo).errors[0].start?.offset, typo.indexOf("long-wrap-threshol"));
const after = source + ".another {";
assert.equal(compileTheme(after).errors[0].start?.offset, after.lastIndexOf("{"));
assert.match(compileTheme("@lyrics { word { scale: 1 / word.progress; } }").errors[0].message, /out of range/);
const mixed = compileTheme(`
@lyrics {
  line { focus {
    font-weight: 500 - abs(line.distance) * 80 + line.progress * expression.intensity * 200;
    before { blur: 2px * abs(line.distance) * (1 - line.progress); }
  } }
  word { scale: 1 + line.progress * sin(word.progress * pi); }
  when fullscreen {
    letter { translate-y: -0.1em * word.progress * letter.progress * expression.stretch; }
  }
}`);
assert.deepEqual(mixed.errors, []);
assert.ok(
  mixed.css.includes(
    "--blyrics-line-weight: formula(font-weight number 500 line.distance abs 80 mul sub line.progress expression.intensity mul 200 mul add)"
  )
);
assert.ok(
  mixed.css.includes("--blyrics-line-blur-before: formula(blur px 2 line.distance abs mul 1 line.progress sub mul)")
);
assert.ok(
  mixed.css.includes("--blyrics-word-animation: formula(scale number 1 line.progress word.progress pi mul sin mul add)")
);
assert.ok(
  mixed.css.includes(
    "--blyrics-letter-animation: formula(translate-y em 0.1 neg word.progress mul letter.progress mul expression.stretch mul)"
  )
);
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
  word { long-wrap-threshold: 10; highlight { lead: 0.1; duration: 1.6; } }
  when richsync and playing {
    word { long-wrap-threshold: 8; highlight { progress: word.progress; } }
  }
  when paused { panel { disable-richsync: true; } }
  when none { panel { passive-scroll-enabled: false; } }
  when fullscreen {
    panel { hide-instrumental-only: true; }
    scroll { below { duration: calc(800ms + abs(line.distance) * 20ms); easing: ease-out; } }
    when richsync { word { long-wrap-threshold: 12; } }
  }
}`);
assert.deepEqual(scoped.errors, []);
const state = { sync: "richsync" as const, playing: true, fullscreen: false };
const windowed = resolveSettings(scoped.css, state);
assert.equal(parseThemeConfig(windowed).get("blyrics-long-word-wrap-threshold"), "8");
assert.equal(parseThemeConfig(windowed).get("blyrics-swipe-lead-ratio"), "0");
const full = resolveSettings(windowed, { ...state, fullscreen: true });
assert.equal(parseThemeConfig(full).get("blyrics-long-word-wrap-threshold"), "12");
assert.equal(
  parseThemeConfig(full).get("blyrics-line-scroll-below-duration"),
  "calc(800ms + var(--blyrics-line-scroll-abs-relative-index) * 20ms)"
);
assert.equal(resolveSettings(full, state), windowed, "PiP can resolve the opener's active sheet again");
const paused = parseThemeConfig(resolveSettings(full, { ...state, playing: false }));
assert.equal(paused.get("blyrics-long-word-wrap-threshold"), "10");
assert.equal(paused.get("blyrics-disable-richsync"), "true");
assert.equal(paused.get("blyrics-swipe-duration-ratio"), "1.6");
assert.ok(!paused.has("blyrics-line-scroll-below-duration"));

// The editor and playback share one default. The unedited theme bypasses
// runtime compilation and uses only the standard keyframe animation path.
const defaultTheme = readFileSync(new URL(`../public/css/themes/${DEFAULT_THEME_FILE}`, import.meta.url), "utf8");
const starter = "/* Default, a theme for BetterLyrics by BetterLyrics undefined */\n/* Start with @lyrics ... */";
const noCompile = async () => assert.fail("Default should be precompiled");
const compiled = compileTheme(defaultTheme);
assert.deepEqual(compiled.errors, []);
assert.match(
  compiled.css,
  /--blyrics-letter-animation: [\w-]+-lift formula\(animation-timeline number syllable.elapsed/
);
assert.match(compiled.css, /-swell formula\(animation-timeline .*?\) formula\(when number syllable.duration 1500 gt\)/);
assert.doesNotMatch(compiled.css, /letter-wave|stagger\(/);
for (const stored of ["", starter, defaultTheme]) {
  assert.equal(editableTheme(stored), defaultTheme);
  const applied = await compileForPlayback(stored, noCompile);
  assert.equal(applied, compiled.css);
}
const custom = starter + "@lyrics { line { color: white; } }";
assert.equal(editableTheme(custom), custom);
const customCss = await compileForPlayback(custom, async text => compileTheme(text).css);
assert.ok(customCss && !customCss.includes("letter-animation"));
assert.equal(await compileForPlayback(custom, async () => null), null);
assert.match(compileTheme("@lyrics { word { letter-wave: true; } }").errors[0].message, /Unknown/);

for (const guide of ["STYLING.md", "STYLING-SKILL.md"]) {
  const markdown = readFileSync(new URL(`../${guide}`, import.meta.url), "utf8");
  for (const [, example] of markdown.matchAll(/^```css\r?\n([\s\S]*?)^```/gm)) {
    const result = compileTheme(example);
    assert.deepEqual([...result.errors, ...result.warnings], [], `${guide}\n${example}`);
    assert.ok(result.css.trim());
  }
}

const line = { words: "Test", durationMs: 3000, startTimeMs: 0 };
assert.equal(sourceSync([{ ...line, parts: [line] }]), "richsync");
assert.equal(sourceSync([{ ...line, startTimeMs: 300 }]), "synced");
assert.equal(sourceSync([{ ...line, isInstrumental: true, parts: [line] }]), "none");
assert.deepEqual(instrumentalFilter(scoped.css, true, false), new Set());
assert.deepEqual(instrumentalFilter(scoped.css, true, true), new Set(["richsync", "synced", "none"]));
