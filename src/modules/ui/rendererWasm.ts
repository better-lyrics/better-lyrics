import { load } from "@braccato/core";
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

export function rendererFonts(base = chrome.runtime.getURL("fonts/")) {
  const fontAsset = (name: string) => new URL("lyrics/" + name, base).href;
  const subset = (name: string, match: RegExp) => ({ url: fontAsset(name + ".woff2"), match });
  const indexes = new Map<string, Promise<Map<number, string>>>();
  function scriptIndex(script: string): Promise<Map<number, string>> {
    const cached = indexes.get(script);
    if (cached) return cached;
    const pending = fetch(fontAsset(script + ".json")).then(async response => {
      if (!response.ok) throw new Error("Could not load packaged font index");
      const ranges: Record<string, string> = await response.json();
      const codes = new Map<number, string>();
      for (const [range, group] of Object.entries(ranges)) {
        if (!/^\[\d+\]$/.test(range)) continue;
        const url = fontAsset(script + "-" + range.slice(1, -1) + ".woff2");
        for (const code of group.split(",")) {
          const [first, last = first] = code.trim().replace(/^U\+/i, "").split("-");
          const end = Number.parseInt(last, 16);
          for (let i = Number.parseInt(first, 16); i <= end; i++) codes.set(i, url);
        }
      }
      return codes;
    });
    indexes.set(script, pending);
    void pending.catch(() => indexes.delete(script));
    return pending;
  }

  async function lyricSubsets(text: string, language?: string): Promise<string[]> {
    if (
      !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u.test(text)
    )
      return [];
    const scripts = new Set<string>();
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) || language?.startsWith("ja")) scripts.add("jp");
    if (/\p{Script=Hangul}/u.test(text) || language?.startsWith("ko")) scripts.add("kr");
    if (!scripts.size || language?.startsWith("zh")) scripts.add(/hant|tw|hk|mo/i.test(language ?? "") ? "tc" : "sc");
    const urls = new Set<string>();
    const remaining = new Set(text);
    for (const script of [...scripts, "sc", "tc", "jp"]) {
      if (!remaining.size) break;
      const index = await scriptIndex(script);
      for (const char of remaining) {
        if (
          !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u.test(
            char
          )
        ) {
          remaining.delete(char);
          continue;
        }
        const url = index.get(char.codePointAt(0) ?? 0);
        if (url) {
          urls.add(url);
          remaining.delete(char);
        }
      }
    }
    return [...urls];
  }

  return {
    themeFonts: {
      fontOrigins: ["https://fonts.gstatic.com", "https://cdn.fontshare.com"],
      stylesheetOrigins: ["https://fonts.googleapis.com", "https://api.fontshare.com"],
    },
    fonts: [
      { url: new URL("Satoshi-Variable.woff2", base).href },
      subset("arabic", /\p{Script=Arabic}/u),
      subset("hebrew", /\p{Script=Hebrew}/u),
      subset("devanagari", /\p{Script=Devanagari}/u),
      subset("thai", /\p{Script=Thai}/u),
      subset("bengali", /\p{Script=Bengali}/u),
      subset("tamil", /\p{Script=Tamil}/u),
      subset("telugu", /\p{Script=Telugu}/u),
      subset("kannada", /\p{Script=Kannada}/u),
      subset("malayalam", /\p{Script=Malayalam}/u),
      subset("gujarati", /\p{Script=Gujarati}/u),
      subset("gurmukhi", /\p{Script=Gurmukhi}/u),
      subset("sinhala", /\p{Script=Sinhala}/u),
      subset("khmer", /\p{Script=Khmer}/u),
      subset("lao", /\p{Script=Lao}/u),
      subset("armenian", /\p{Script=Armenian}/u),
      subset("georgian", /\p{Script=Georgian}/u),
      subset("ethiopic", /\p{Script=Ethiopic}/u),
      subset("greek", /[\u0370-\u03ff]/u),
      subset("greek-ext", /[\u1f00-\u1fff]/u),
      subset("cyrillic", /[\u0400-\u045f\u0490-\u0491\u04b0-\u04b1]/u),
      subset("cyrillic-ext", /[\u0460-\u052f\u1c80-\u1c8a\u2de0-\u2dff\ua640-\ua69f]/u),
      subset("vietnamese", /[\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/u),
      subset("latin-ext", /[\u0180-\u01a0\u01a2-\u01ae\u01b1-\u024f\u1e00-\u1e9f]/u),
    ],
    subsets: lyricSubsets,
    onError: logCore,
  };
}

export async function loadLyricsRenderer(): Promise<void> {
  try {
    const initialize: (bytes: ArrayBuffer, fonts: ReturnType<typeof rendererFonts>) => Promise<void> = load;
    await initialize(await rendererBytes(), rendererFonts());
  } catch (error) {
    logCore(RENDERER_WASM_LOAD_FAILED_LOG, error);
  }
}

let dataUrl: Promise<string> | undefined;
export function rendererWasmDataUrl(): Promise<string> {
  dataUrl ??= rendererBytes().then(
    bytes =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([bytes], { type: "application/wasm" }));
      })
  );
  return dataUrl;
}
