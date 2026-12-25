import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Rule } from "@core/lyricsTheme/program";
import { withPanelFade } from "@modules/ui/panelFade";

const stylesheet = readFileSync(new URL("../../../public/css/ytmusic/general.css", import.meta.url), "utf8");
let supported = "";
Object.assign(globalThis, {
  CSS: { supports: (condition: string) => stylesheet.includes(`@supports ${(supported = condition)} {`) },
});

const rule = (values: Rule["values"]): Rule => ({ conditions: [], values, settings: {}, keyframes: {} });
const themed = rule({ "--blyrics-fade": "12%" });
const [fade, ...others] = withPanelFade({ css: "", rules: [themed] }) ?? [];

assert.deepEqual(others, [themed], "the theme's rules come last, so that its own fade wins");
assert.ok(stylesheet.includes(`@media (${fade.conditions[0].replace("(", ": ")}`), "where the mask goes");
assert.ok(stylesheet.includes(`transparent, #000 ${fade.values["--blyrics-fade"]}`), "as wide as the mask");
assert.ok(supported, "only where the footer can fade too");

const mask = "mask-image: linear-gradient(transparent, black)";
const cases: [string, boolean][] = [
  [`#tab-renderer { color: red; ${mask}; }`, false],
  ["@media (min-width: 900px) {\n#tab-renderer[page-type] {\n  -webkit-mask-image: none;\n}\n}", false],
  [`[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] { ${mask} }`, false],
  [`#tab-renderer { &::before { color: red; } ${mask}; }`, false],
  [`#tab-renderer { &:hover { ${mask} } }`, false],
  [`#tab-renderer { color: red; }\n#song-image { ${mask} }`, true],
  [".blyrics-footer__container { opacity: 0; animation: card-in 600ms forwards; }", false],
  ["@media (hover) {\n.blyrics-footer > * { &:hover { animation-name: shake; } }\n}", false],
  [".blyrics-no-lyrics-button-container button { animation: glow 2s infinite; }", false],
  [".blyrics-footer { animation: none !important; transition: opacity 1s; }\nimg { animation: glow 2s; }", true],
];
for (const [css, drawn] of cases) assert.equal(!!withPanelFade({ css, rules: [] }), drawn, css);
assert.equal(
  withPanelFade({ css: "", rules: [rule({ "--blyrics-mask": "none" })] }),
  null,
  "a mask of the renderer's own"
);

console.log("Panel fade self-check passed: the renderer's fade matches the stylesheet's and makes way for a theme's");
