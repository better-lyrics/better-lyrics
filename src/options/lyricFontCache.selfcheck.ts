import assert from "node:assert/strict";

Object.defineProperty(navigator, "onLine", { value: false });
Object.assign(globalThis, { chrome: { runtime: { onMessage: { addListener() {} } } } });

const { download } = await import("@/options/lyricFontCache");
const url = "https://fonts.gstatic.com/s/example/v1/latin.woff2";
const bytes = new Uint8Array([119, 79, 70, 50]);

globalThis.fetch = async (input, options) => {
  if (input === url && options?.cache === "force-cache") return new Response(bytes);
  throw new TypeError("Offline");
};

assert.deepEqual(await download({ url }), bytes);
await assert.rejects(download({ url: url.replace("latin", "missing") }), /Offline/);
