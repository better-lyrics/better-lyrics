import { load } from "@braccato/core";
import { enableNativeText } from "@braccato/core/native";
import { RENDERER_WASM_LOAD_FAILED_LOG } from "@constants";
import { logCore } from "@core/logger";

// Fetch once from the extension package. Compile off the synchronous
// document-start path while the host and the stylesheets are loading.
let source: Promise<ArrayBuffer> | undefined;
function rendererBytes(): Promise<ArrayBuffer> {
  source ??= fetch(chrome.runtime.getURL("native/browser.wasm")).then(response => {
    if (!response.ok) throw new Error(`Renderer request failed (${response.status})`);
    return response.arrayBuffer();
  });
  return source;
}

export async function loadLyricsRenderer(): Promise<void> {
  try {
    await load(await rendererBytes());
  } catch (error) {
    logCore(RENDERER_WASM_LOAD_FAILED_LOG, error);
  }
}

// Only Firefox's page-world bridge needs a data URL. Do this once
// when the bridge asks, and keep all other views on the binary path.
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

// Only the main lyrics view prewarms native text. Options and the Firefox
// page-world bridge use the small renderer.
let preparing = false;
export function prepareLyricFonts(): void {
  if (preparing || typeof enableNativeText !== "function") return;
  preparing = true;
  const asset = (name: string) => chrome.runtime.getURL(name);
  const subset = (name: string, match: RegExp) => ({ url: asset(`native/${name}.woff2`), match });
  const onError = (error: unknown) => logCore("Using browser font layout", error);
  void enableNativeText({
    wasm: asset("native/lyrics.wasm"),
    // Use the same font providers as our browser stylesheets. Themes
    // cannot grant network access to additional origins.
    themeFonts: {
      fontOrigins: ["https://fonts.gstatic.com", "https://cdn.fontshare.com"],
      stylesheetOrigins: ["https://fonts.googleapis.com", "https://api.fontshare.com"],
    },
    fonts: [
      { url: asset("fonts/Satoshi-Variable.woff2") },
      subset("arabic", /\p{Script=Arabic}/u),
      subset("hebrew", /\p{Script=Hebrew}/u),
      subset("devanagari", /\p{Script=Devanagari}/u),
      subset("thai", /\p{Script=Thai}/u),
      subset("greek", /[\u0370-\u03ff]/u),
      subset("greek-ext", /[\u1f00-\u1fff]/u),
      subset("cyrillic", /[\u0400-\u045f\u0490-\u0491\u04b0-\u04b1]/u),
      subset("cyrillic-ext", /[\u0460-\u052f\u1c80-\u1c8a\u2de0-\u2dff\ua640-\ua69f]/u),
      subset("vietnamese", /[\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/u),
      subset("latin-ext", /[\u0180-\u01a0\u01a2-\u01ae\u01b1-\u024f\u1e00-\u1e9f]/u),
    ],
    exclude: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}]/u,
    onError,
  }).catch(error => {
    preparing = false;
    onError(error);
  });
}
