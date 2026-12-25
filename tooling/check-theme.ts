import assert from "node:assert/strict";
import { parseThemeConfig } from "@braccato/core/themeSettings";
import { compileWithDetails } from "rics";
import { DEFAULT_THEME_FILE, compileForPlayback, editableTheme } from "@core/lyricsTheme/defaults";
import { compileTheme } from "@core/lyricsTheme/compile";
import { resolveSettings, sourceSync, instrumentalFilter } from "@core/lyricsTheme/state";
import { initSync } from "@braccato/theme-compiler/web";
import { readFileSync } from "node:fs";

initSync({ module: readFileSync(new URL(import.meta.resolve("@braccato/theme-compiler/lyrics_theme_bg.wasm"))) });

const legacy = '/* @lyrics { } */ svg line { content: "@lyrics"; stroke: red; }';
assert.equal(compileTheme(legacy).css, compileWithDetails(legacy).css);

const nested = "main:not(.mini,.video) { & .art { isolation:isolate; @media (min-width:600px) { rotate:4deg } } }";
const player = compileTheme(nested + "@lyrics { line { color: #fff; } }");
assert.deepEqual(player.errors, []);
assert.ok(player.css.startsWith(nested));
assert.equal(player.rules?.[0].values["--blyrics-lyric-inactive-color"], "#fff");

const nestedSource = nested + '@lyrics { line { color: #fff; } } a { content: "🌊 }"; /* { */ }';
assert.deepEqual(compileTheme(nestedSource).errors, []);
for (const suffix of [".broken {", "}", "/*", "a { content: '", "a { width: calc(10px; }", "a[hidden { }"]) {
  const broken = compileTheme(nestedSource + suffix);
  assert.equal(broken.errors.length, 1, suffix);
  assert.equal(broken.css, "");
  assert.ok(broken.errors[0].start!.offset >= nestedSource.length);
}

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

for (const [section, previous, current, setting] of [
  ["scroll", "early-seconds", "early", "early-scroll-consider-s"],
  ["panel", "passive-scroll-seconds-per-line", "passive-scroll-line-duration"],
  ["panel", "passive-scroll-bottom-pause-s", "passive-scroll-bottom-pause"],
  ["panel", "passive-scroll-reset-duration-s", "passive-scroll-reset-duration"],
  ["panel", "passive-scroll-top-pause-s", "passive-scroll-top-pause"],
  ["panel", "lyric-ending-threshold-s", "lyric-ending-threshold"],
]) {
  const declaration = `${previous}: 0.67`;
  const original = `@lyrics { ${section} { ${declaration}; } }`;
  const issue = compileTheme(original).errors[0]?.report;
  assert.ok(issue, previous);
  assert.equal(issue.code, "LY002");
  assert.equal(original.slice(issue.from, issue.to), declaration);
  assert.equal(issue.replacement, `${current}: 670ms`);
  const fixed = original.slice(0, issue.from) + issue.replacement + original.slice(issue.to);
  for (const time of ["670ms", "670", "0.67s"]) {
    const result = compileTheme(fixed.replace("670ms", time));
    assert.deepEqual(result.errors, []);
    assert.equal(parseThemeConfig(result.css).get(`blyrics-${setting ?? previous}`), "0.67", current);
  }
}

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
const rules = scoped.rules!;
const rangeRules = compileTheme(`@lyrics {
  when hdr and playing { panel { hide-instrumental-only: true; } }
  when sdr { panel { hide-instrumental-only: false; } }
}`);
assert.deepEqual(rangeRules.errors, []);
assert.ok(rangeRules.rules);
assert.deepEqual(instrumentalFilter(rangeRules.rules, true, false), new Set());
assert.deepEqual(instrumentalFilter(rangeRules.rules, true, false, [], true), new Set(["richsync", "synced", "none"]));
assert.deepEqual(instrumentalFilter(rangeRules.rules, false, false, [], true), new Set());
const windowed = resolveSettings(rules, state);
assert.equal(windowed.get("blyrics-long-word-wrap-threshold"), "8");
assert.equal(windowed.get("blyrics-swipe-lead-ratio"), "0");
const full = resolveSettings(rules, { ...state, fullscreen: true });
assert.equal(full.get("blyrics-long-word-wrap-threshold"), "12");
assert.equal(
  full.get("blyrics-line-scroll-below-duration"),
  "calc(800ms + var(--blyrics-line-scroll-abs-relative-index) * 20ms)"
);
assert.deepEqual(resolveSettings(rules, state), windowed);
const paused = resolveSettings(rules, { ...state, playing: false });
assert.equal(paused.get("blyrics-long-word-wrap-threshold"), "10");
assert.equal(paused.get("blyrics-disable-richsync"), "true");
assert.equal(paused.get("blyrics-swipe-duration-ratio"), "1.6");
assert.ok(!paused.has("blyrics-line-scroll-below-duration"));

const defaultTheme = readFileSync(new URL(`../public/css/themes/${DEFAULT_THEME_FILE}`, import.meta.url), "utf8");
const starter = "/* Default, a theme for BetterLyrics by BetterLyrics undefined */\n/* Start with @lyrics ... */";
const noCompile = async () => assert.fail("Default should be precompiled");
const compiled = compileTheme(defaultTheme);
assert.deepEqual(compiled.errors, []);
assert.equal(compiled.rules?.[0].keyframes["bl-0-lift"].at(-1)?.values.transform, "translateY(-0.02em)");
const palette = compileTheme("$one: #cc8844; $two: $one; @lyrics { line { color: $two; } }");
assert.deepEqual(palette.errors, []);
assert.ok(Object.values(palette.rules?.[0].values ?? {}).includes("#cc8844"));
assert.match(
  compiled.css,
  /--blyrics-letter-animation: [\w-]+-lift formula\(animation-timeline number syllable.elapsed/
);
assert.match(compiled.css, /-swell formula\(animation-timeline .*?\) formula\(when number syllable.duration 1500 gt\)/);
assert.doesNotMatch(compiled.css, /letter-wave|stagger\(/);
for (const stored of ["", starter, defaultTheme]) {
  assert.equal(editableTheme(stored), defaultTheme);
  const applied = await compileForPlayback(stored, noCompile);
  assert.equal(applied?.css, compiled.css);
  assert.deepEqual(applied?.rules, compiled.rules);
}
const custom = starter + "@lyrics { line { color: white; } }";
assert.equal(editableTheme(custom), custom);
const customCss = await compileForPlayback(custom, async text => {
  const { css, rules = [] } = compileTheme(text);
  return { css, rules };
});
assert.ok(customCss && !customCss.css.includes("letter-animation"));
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
assert.deepEqual(instrumentalFilter(rules, true, false), new Set());
assert.deepEqual(instrumentalFilter(rules, true, true), new Set(["richsync", "synced", "none"]));

const hideInstrumentals = "/* blyrics-hide-instrumental-only = TRUE; */";
const allSyncTypes = new Set(["richsync", "synced", "none"]);
assert.deepEqual(instrumentalFilter(compileTheme(hideInstrumentals).rules ?? [], true, false), allSyncTypes);
const mixedSettings = compileTheme(
  hideInstrumentals + "@lyrics { when richsync and paused { panel { hide-instrumental-only: false; } } }"
);
assert.deepEqual(mixedSettings.errors, []);
assert.deepEqual(instrumentalFilter(mixedSettings.rules ?? [], true, false), allSyncTypes);
assert.deepEqual(instrumentalFilter(mixedSettings.rules ?? [], false, false), new Set(["synced", "none"]));

const plainCss = "article { aspect-ratio: 1 / 1 !important; }";
const mixedCss = compileTheme(plainCss + "@lyrics { line { animate-scale: false; } word { wobble-duration: 750ms; } }");
assert.deepEqual(mixedCss.errors, []);
assert.ok(mixedCss.css.includes(plainCss));
assert.equal(mixedCss.rules?.[0].values["--blyrics-animate-line-scale"], "0");
assert.equal(mixedCss.rules?.[0].values["--blyrics-wobble-duration"], "750ms");
assert.ok(compileTheme("$x: 1; " + plainCss + "@lyrics { line { scale: 1; } }").errors.length);
assert.ok(compileTheme(plainCss + "@lyrics { line { typo: 1; } }").errors.length);

const responsive = compileTheme(`@lyrics {
  when richsync and min-width(900px) and min-height(540px) {
    word { unsung-color: #abc; past-color: white; upcoming-color: #def; }
    line { preplay: upcoming; focus { sepia: 0 1; hue-rotate: 0 155; } }
    line:hover {
      plate-clip: 0 .1 1 0 1 .9 0 1;
      plate-bands: .8 .32 .18 .14;
      plate-keyframe: .65 .97 1.05;
      plate-accent-color: #eee;
    }
    singer(v2) { plate-origin: right; }
    scroll { target: .4; }
  }
}`);
assert.deepEqual(responsive.errors, []);
const responsiveRule = responsive.rules?.find(rule => rule.conditions.length);
assert.deepEqual(responsiveRule?.conditions, ["richsync", "min-width(900px)", "min-height(540px)"]);
assert.equal(responsiveRule?.values["--blyrics-word-unsung-color"], "#abc");
assert.equal(responsiveRule?.values["--blyrics-singer-v2-plate-origin"], "right");
const dimensions = ["min-width(900px)", "min-height(540px)"];
const settingsAt = (viewport: string[]) =>
  resolveSettings(responsive.rules ?? [], { sync: "richsync", playing: true, fullscreen: false, viewport });
assert.equal(settingsAt(dimensions).get("blyrics-target-scroll-pos-ratio"), ".4");
assert.equal(settingsAt(dimensions.slice(1)).size, 0);
for (const invalid of [
  "when min-width(2em) { line { color: white; } }",
  "line:hover { plate-clip: 0 1; }",
  "line:hover { plate-bands: 9 0 0 0; }",
  "line:hover { plate-keyframe: 1 1 1; }",
  "singer(v2) { plate-origin: top; }",
])
  assert.ok(compileTheme("@lyrics {" + invalid + "}").errors.length, invalid);

const pulseVariant = compileTheme(
  readFileSync(new URL("./fixtures/themes/MaterialPulseTimeline.rics", import.meta.url), "utf8")
);
assert.deepEqual(pulseVariant.errors, []);
const pulseRule = pulseVariant.rules![0];
assert.match(
  pulseRule.values["--blyrics-letter-animation"],
  /expand formula\(animation-timeline number syllable.elapsed/
);
assert.ok(
  Object.values(pulseRule.keyframes).some(stops =>
    stops.some(({ values }) => values.width === "+0.125" && values["font-weight"] === "+400")
  )
);

const overlapping = `/* 🎵 */ @lyrics {
  @keyframes lift { to { translate-y: -0.1em; } }
  @keyframes extra { to { translate-y: -0.2em; } }
  letter { animation: lift, extra; handoff: 120ms; }
}`;
const layered = compileTheme(overlapping);
assert.deepEqual(layered.errors, []);
assert.equal(layered.motionWarnings?.length, 1);
const stackFix = layered.motionWarnings?.[0];
assert.ok(stackFix?.replacement);
assert.equal(overlapping.slice(stackFix.from, stackFix.to), "-0.2em");
const fixedTheme = compileTheme(
  overlapping.slice(0, stackFix.from) + stackFix.replacement + overlapping.slice(stackFix.to)
);
assert.deepEqual(fixedTheme.errors, []);
assert.deepEqual(fixedTheme.motionWarnings, []);
assert.match(fixedTheme.css, /--blyrics-letter-layers: translate-y -;/);

const sunset = compileTheme(readFileSync(new URL("./fixtures/themes/SunsetFM.rics", import.meta.url), "utf8"));
assert.deepEqual(sunset.errors, []);
assert.deepEqual(sunset.motionWarnings, []);
assert.match(sunset.css, /--blyrics-letter-layers: [^;]+ -;/);
assert.match(sunset.css, /formula\(\+glow-radius px/);

const videoPalette = compileTheme(readFileSync("benchmarks/media/video-palette.rics", "utf8"));
assert.deepEqual(videoPalette.errors, []);
const paletteRule = videoPalette.rules?.[0];
assert.ok(paletteRule);
assert.equal(paletteRule.settings["blyrics-shader-videoColorResponse"], "0");
assert.equal(paletteRule.settings["blyrics-shader-mediaColorResponse"], "100");
assert.equal(
  paletteRule.values["--blyrics-lyric-active-color"],
  "var(--blyrics-video-primary, var(--blyrics-album-primary, white))"
);
assert.equal(paletteRule.values["--blyrics-highlight-glow-opacity"], "var(--blyrics-video-brightness, 1)");

const reference = JSON.parse(
  readFileSync(new URL(import.meta.resolve("@braccato/theme-compiler/reference.json")), "utf8")
);
const styling = readFileSync("STYLING.md", "utf8");
const skill = readFileSync("STYLING-SKILL.md", "utf8");
const messages = JSON.parse(readFileSync("_locales/en/messages.json", "utf8"));
for (const table of reference.tables) assert.ok(styling.includes(table), table.split("\n")[0]);
for (const token of reference.skill) assert.ok(skill.includes("`" + token + "`"), token);
assert.ok(skill.includes(styling.split("| Previous spelling |")[1].split("\n\n")[0]));
for (const [key, [text]] of Object.entries<[string, string]>(reference.messages)) {
  assert.equal(messages[key].message, text, key);
  assert.ok(messages[key].description, key);
}
