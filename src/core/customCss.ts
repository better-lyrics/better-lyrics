import { compressPayload } from "@core/compression";
import { getLocalStorage, clearLyricCache, removeLocalKeysMatching } from "@core/storage";
import { errorCore, logCore } from "@core/logger";

const SYNC_STORAGE_LIMIT = 7000;
const LOCAL_STORAGE_SAFE_LIMIT = 500 * 1024;
const LOCAL_STORAGE_TOTAL = 5 * 1024 * 1024;
const CHUNK_SIZE = 100 * 1024;
const COMPRESSION_THRESHOLD = 50000;
const SPACE_HEADROOM = 1.2;

type StorageStrategy = "local" | "sync" | "chunked";

interface SaveResult {
  success: boolean;
  strategy?: StorageStrategy;
  error?: any;
}

/** Theme records come from unvalidated metadata.json, so creators may be absent or not an array. */
export function formatCreators(creators: string[] | undefined): string {
  return Array.isArray(creators) && creators.length > 0 ? creators.join(", ") : "Unknown";
}

export function buildStoreThemeContent(title: string, creators: string[] | undefined, css: string): string {
  return `/* ${title}, a marketplace theme by ${formatCreators(creators)} */\n\n${css}\n`;
}

async function reserveLocalSpace(bytes: number): Promise<void> {
  const { local } = chrome.storage;
  if (
    typeof local.getBytesInUse === "function" &&
    (await local.getBytesInUse()) + bytes * SPACE_HEADROOM > LOCAL_STORAGE_TOTAL
  ) {
    const removed = await clearLyricCache();
    logCore("Removed cached lyrics to make room for CSS:", removed);
  }
}

async function storeCSS(css: string, bytes: number, cssCompressed: boolean, strategy: StorageStrategy) {
  const { local, sync } = chrome.storage;
  const metadata = { cssStorageType: strategy, cssCompressed };
  // An interrupted save in an older version can leave chunks without a count.
  const keys = ["customCSS_chunkCount", "customCSS_chunked", "customCSS_chunk_0"];
  if (strategy === "sync") keys.push("customCSS", "cssCompressed");
  const [previous] = await Promise.all([
    getLocalStorage<{ customCSS_chunkCount?: number }>(strategy === "chunked" ? "customCSS_chunkCount" : keys),
    strategy !== "sync" && reserveLocalSpace(bytes),
  ]);

  if (strategy === "chunked") {
    const count = Math.ceil(css.length / CHUNK_SIZE);
    const chunks: Record<string, string> = {};
    for (let i = 0; i < count; i++) {
      chunks[`customCSS_chunk_${i}`] = css.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    }
    // Deliver a consistent set to storage listeners, including readers in other tabs.
    await local.set({ ...chunks, customCSS_chunked: true, customCSS_chunkCount: count });
    await sync.set({ ...metadata, customCSS_chunkCount: count });
    await local.remove(["customCSS", "cssCompressed"]);
    if ((previous.customCSS_chunkCount ?? 0) > count) {
      await removeLocalKeysMatching(key => key.startsWith("customCSS_chunk_") && !Object.hasOwn(chunks, key));
    }
  } else {
    if (strategy === "sync") {
      await sync.set({ ...metadata, customCSS: css });
    } else {
      await local.set({ customCSS: css, cssCompressed });
      await sync.set(metadata);
    }

    const obsolete = Object.keys(previous);
    if (obsolete.some(key => key.startsWith("customCSS_chunk"))) {
      await removeLocalKeysMatching(key => key.startsWith("customCSS_chunk_") || obsolete.includes(key));
    } else if (obsolete.length) {
      await local.remove(obsolete);
    }
  }
  if (strategy !== "sync") await sync.remove("customCSS");
}

let lastWrite: Promise<SaveResult> | undefined;

export function saveCustomCss(css: string): Promise<SaveResult> {
  // Compression can finish out of order, and the payload and its storage mode must stay together.
  if (globalThis.navigator?.locks) return navigator.locks.request("blyrics-custom-css", () => writeCSS(css));
  // Without Web Locks we can still serialize saves within this editor.
  const write = () => writeCSS(css);
  lastWrite = lastWrite ? lastWrite.then(write, write) : write();
  return lastWrite;
}

async function writeCSS(css: string): Promise<SaveResult> {
  const utf8 = new TextEncoder().encode(css);
  const payload = utf8.length > COMPRESSION_THRESHOLD ? await compressPayload(css, utf8) : css;
  // Compressed values are ASCII. A failed compression returns the original source.
  const compressed = payload !== css;
  const bytes = compressed ? payload.length : utf8.length;
  const strategy = bytes > LOCAL_STORAGE_SAFE_LIMIT ? "chunked" : bytes > SYNC_STORAGE_LIMIT ? "local" : "sync";
  try {
    await storeCSS(payload, bytes, compressed, strategy);
    return { success: true, strategy };
  } catch (error) {
    if (strategy !== "chunked" && /quota/i.test(String(error instanceof Error ? error.message : error))) {
      try {
        await storeCSS(payload, bytes, compressed, "chunked");
        return { success: true, strategy: "chunked" };
      } catch (chunkError) {
        errorCore("Chunked storage fallback failed:", chunkError);
        return { success: false, error: chunkError };
      }
    }
    errorCore("Storage save attempt failed:", error);
    return { success: false, error };
  }
}
