import assert from "node:assert/strict";

import { readFileSync } from "node:fs";

Object.defineProperty(navigator, "onLine", { value: false });
Object.assign(globalThis, {
  chrome: {
    i18n: { getMessage: (key: string, hosts: string) => key + hosts },
    runtime: { onMessage: { addListener() {} } },
  },
});

const { download } = await import("@/options/lyricFontCache");
const url = "https://fonts.gstatic.com/s/example/v1/latin.woff2";
const bytes = new Uint8Array([119, 79, 70, 50]);

globalThis.fetch = async (input, options) => {
  if (input === url && options?.cache === "force-cache") return new Response(bytes);
  throw new TypeError("Offline");
};

assert.deepEqual(await download({ url }), bytes);
await assert.rejects(download({ url: url.replace("latin", "missing") }), /Offline/);

const { isThemeFont, themeFonts } = await import("@modules/ui/lyricFont");
const { fontDiagnostics } = await import("@/options/editor/features/fontDiagnostics");
const manifest = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"));
const directives = manifest.content_security_policy.extension_pages
  .split(";")
  .map((part: string) => part.trim().split(/\s+/));
function permits(directive: string, origin: string) {
  assert.ok(directives.find(([name]: string[]) => name === directive)?.includes(origin), directive + " " + origin);
}
for (const origin of themeFonts.fontOrigins) {
  permits("font-src", origin);
  permits("connect-src", origin);
  const file = origin + "/path/font.woff2?v=1";
  assert.ok(isThemeFont(file));
  assert.deepEqual(fontDiagnostics(`@font-face { src: url('${file}'); }`), []);
}
for (const origin of themeFonts.stylesheetOrigins) {
  permits("style-src", origin);
  permits("connect-src", origin);
  assert.deepEqual(fontDiagnostics(`@import url("${origin}/font.css");`), []);
}
for (const origin of [
  "https://raw.githubusercontent.com",
  "https://cdn.jsdelivr.net.example.org",
  "https://user@fonts.boidu.dev",
  "http://fonts.bunny.net",
  "https://unpkg.com:8443",
]) {
  const file = origin + "/font.woff2";
  assert.ok(!isThemeFont(file));
  const css = `@font-face { src: url('${file}'); }`;
  const [warning] = fontDiagnostics(css);
  assert.equal(css.slice(warning.from, warning.to), file);
  assert.match(warning.message, /r2\.fonts\.boidu\.dev/);
}
assert.equal(fontDiagnostics('/* @import "https://example.org/a"; */').length, 0);
