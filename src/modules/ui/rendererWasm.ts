import { isThemeFont, readLyricFont, themeFonts } from "@modules/ui/lyricFont";
import { load, type Lyric } from "@braccato/core";
import { RENDERER_WASM_LOAD_FAILED_LOG } from "@constants";
import { logCore } from "@core/logger";

let source: Promise<ArrayBuffer> | undefined;
function rendererBytes(): Promise<ArrayBuffer> {
  source ??= fetch(chrome.runtime.getURL("wasm/renderer.wasm")).then(response => {
    if (!response.ok) throw new Error(`Renderer request failed (${response.status})`);
    return response.arrayBuffer();
  });
  return source;
}

export function rendererFonts(base = chrome.runtime.getURL("fonts/"), readSubset = readLyricFont) {
  const fontAsset = (name: string) => new URL("lyrics/" + name, base).href;
  const script = (name: string, match: RegExp) => ({ name, match });
  const scriptsByText = [
    script("arabic", /\p{Script=Arabic}/u),
    script("hebrew", /\p{Script=Hebrew}/u),
    script("devanagari", /\p{Script=Devanagari}/u),
    script("thai", /\p{Script=Thai}/u),
    script("bengali", /\p{Script=Bengali}/u),
    script("tamil", /\p{Script=Tamil}/u),
    script("telugu", /\p{Script=Telugu}/u),
    script("kannada", /\p{Script=Kannada}/u),
    script("malayalam", /\p{Script=Malayalam}/u),
    script("gujarati", /\p{Script=Gujarati}/u),
    script("gurmukhi", /\p{Script=Gurmukhi}/u),
    script("sinhala", /\p{Script=Sinhala}/u),
    script("khmer", /\p{Script=Khmer}/u),
    script("lao", /\p{Script=Lao}/u),
    script("armenian", /\p{Script=Armenian}/u),
    script("georgian", /\p{Script=Georgian}/u),
    script("ethiopic", /\p{Script=Ethiopic}/u),
    script("greek", /[\u0370-\u03ff]/u),
    script("greek-ext", /[\u1f00-\u1fff]/u),
    script("cyrillic", /[\u0400-\u045f\u0490-\u0491\u04b0-\u04b1]/u),
    script("cyrillic-ext", /[\u0460-\u052f\u1c80-\u1c8a\u2de0-\u2dff\ua640-\ua69f]/u),
    script("vietnamese", /[\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/u),
    script("latin-ext", /[\u0180-\u01a0\u01a2-\u01ae\u01b1-\u024f\u1e00-\u1e9f]/u),
  ];
  type Index = Record<number, number[]>;
  const indexes = new Map<string, Promise<Index>>();
  function scriptIndex(script: string): Promise<Index> {
    const cached = indexes.get(script);
    if (cached) return cached;
    const pending = fetch(fontAsset(script + ".json")).then(response => {
      if (!response.ok) throw new Error("Could not load packaged font index");
      return response.json() as Promise<Index>;
    });
    indexes.set(script, pending);
    void pending.catch(() => indexes.delete(script));
    return pending;
  }

  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
  async function lyricSubsets(text: string, language?: string): Promise<string[]> {
    const urls = scriptsByText.filter(({ match }) => match.test(text)).map(({ name }) => name);
    if (!cjk.test(text)) return urls;
    const scripts = new Set<string>();
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) || language?.startsWith("ja")) scripts.add("jp");
    if (/\p{Script=Hangul}/u.test(text) || language?.startsWith("ko")) scripts.add("kr");
    if (!scripts.size || language?.startsWith("zh")) scripts.add(/hant|tw|hk|mo/i.test(language ?? "") ? "tc" : "sc");
    scripts.add("sc").add("tc").add("jp");
    const remaining = new Set<number>();
    for (const char of text) if (cjk.test(char)) remaining.add(char.codePointAt(0)!);

    for (const script of scripts) {
      if (!remaining.size) break;
      const index = await scriptIndex(script);
      const needed = new Set<number>();
      for (const point of remaining) {
        const group = index[point >>> 8]?.[point & 255];
        if (group >= 0) {
          needed.add(group);
          remaining.delete(point);
        }
      }
      for (const group of needed) urls.push(script + "-" + group);
    }
    return urls;
  }

  return {
    themeFonts,
    fonts: [{ url: new URL("Satoshi-Variable.woff2", base).href }],
    subsets: lyricSubsets,
    readSubset,
    readThemeFont: (url: string) => (isThemeFont(url) ? readSubset(url) : undefined),
    dictionaryUrl: (name: string) => fontAsset(name + ".bin"),
    onError: logCore,
  };
}

let mainFonts: ReturnType<typeof rendererFonts> | undefined;
let warmedFonts = new Map<string, ReturnType<typeof readLyricFont>>();

// Subset IDs come from the packaged indexes. This only skips speculative work:
// if Braccato evicts a face it can still request the bytes again.
const deliveredSubsets = new Set<string>();

async function readSubset(id: string) {
  const warmed = warmedFonts.get(id);
  warmedFonts.delete(id);
  const bytes = await (warmed ?? readLyricFont(id));
  if (!isThemeFont(id)) deliveredSubsets.add(id);
  return bytes;
}

export async function warmLyricFonts(lyrics: Lyric[], language: string | null | undefined, signal: AbortSignal) {
  if (!mainFonts) return;
  const previous = warmedFonts;
  const fonts = new Map<string, ReturnType<typeof readLyricFont>>();
  warmedFonts = fonts;
  const text = lyrics.map(line => line.words).join(" ");
  const ids = await mainFonts.subsets(text, language ?? undefined);
  if (signal.aborted || warmedFonts !== fonts) return;
  signal.addEventListener("abort", () => fonts.clear(), { once: true });
  for (const id of ids.slice(0, 256)) {
    if (deliveredSubsets.has(id)) continue;
    const pending = previous.get(id) ?? readLyricFont(id);
    fonts.set(id, pending);
    void pending.catch(() => fonts.delete(id));
  }
}

export async function loadLyricsRenderer(): Promise<void> {
  try {
    // Gecko shares the fetched bytes with the page-world Picture-in-Picture host.
    // Elsewhere wasm-bindgen can compile the response as it arrives.
    const source = "wrappedJSObject" in window ? await rendererBytes() : chrome.runtime.getURL("wasm/renderer.wasm");
    mainFonts ??= rendererFonts(undefined, readSubset);
    await load(source, mainFonts, chrome.runtime.getURL("wasm/braccato_gl.js"));
  } catch (error) {
    logCore(RENDERER_WASM_LOAD_FAILED_LOG, error);
  }
}

let dataUrl: Promise<string> | undefined;
export function rendererWasmDataUrl(): Promise<string> {
  dataUrl ??= rendererBytes()
    .then(
      bytes =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(new Blob([bytes], { type: "application/wasm" }));
        })
    )
    .finally(() => {
      // Both worlds own their compiled renderer now or have their own reference
      // to the bytes. A new page host can request a fresh copy if needed.
      source = undefined;
      dataUrl = undefined;
    });
  return dataUrl;
}
