import { load } from "@braccato/core";
import { RENDERER_WASM_LOAD_FAILED_LOG } from "@constants";
import { logCore } from "@core/logger";

// Fetch once from the extension package. Compile off the synchronous
// document-start path while the host and the stylesheets are loading.
let source: Promise<ArrayBuffer> | undefined;
function rendererBytes(): Promise<ArrayBuffer> {
  source ??= fetch(chrome.runtime.getURL("wasm/renderer.wasm")).then(response => {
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
