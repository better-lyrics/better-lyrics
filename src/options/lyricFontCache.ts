import { isThemeFont } from "@modules/ui/lyricFont";
import { warnBackground } from "@core/logger";

const LIMIT = 48 * 1024 * 1024;
const pending = new Map<string, Promise<string>>();
type Slice = { url: string; sha256?: string };
type Usage = { key: string; size: number; time: number };
type Entry = { bytes: Uint8Array<ArrayBuffer>; digest: string };
let database: Promise<IDBDatabase> | undefined;
const indexes = new Map<string, Promise<Record<string, Slice>>>();

function openCache() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("lyric-fonts", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("fonts");
      request.result.createObjectStore("usage", { keyPath: "key" });
    };
    request.onsuccess = () => {
      request.result.onclose = () => {
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Font cache blocked"));
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  return base64(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

async function cache(key: string, write?: Entry | null): Promise<Entry | undefined> {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["fonts", "usage"], "readwrite");
    const fonts = tx.objectStore("fonts");
    const usage = tx.objectStore("usage");
    const remove = (id: string) => {
      fonts.delete(id);
      usage.delete(id);
    };
    let result: Entry | undefined;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
    if (write === null) {
      remove(key);
    } else if (write) {
      fonts.put(write, key);
      usage.put({ key, size: write.bytes.byteLength, time: Date.now() });
      const all = usage.getAll();
      all.onsuccess = () => {
        const rows: Usage[] = all.result;
        let total = rows.reduce((sum, row) => sum + row.size, 0);
        if (total <= LIMIT) return;
        for (const row of rows.sort((a, b) => a.time - b.time)) {
          remove(row.key);
          total -= row.size;
          if (total <= LIMIT) break;
        }
      };
    } else {
      const read = fonts.get(key);
      read.onsuccess = () => {
        result = read.result;
        if (result?.bytes instanceof Uint8Array) usage.put({ key, size: result.bytes.byteLength, time: Date.now() });
      };
    }
  });
}

async function cached(key: string, hash?: string) {
  const entry = await cache(key).catch(() => undefined);
  if (!entry) return;
  if (
    entry.bytes instanceof Uint8Array &&
    (!hash || hash === entry.digest) &&
    (await digest(entry.bytes)) === entry.digest
  )
    return entry.bytes;
  await cache(key, null).catch(() => undefined);
}

export async function download(slice: Slice) {
  for (const mode of ["force-cache", "reload"] as const) {
    const response = await fetch(slice.url, {
      cache: mode,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Font request failed (${response.status})`);
    if (!response.body || Number(response.headers.get("content-length")) > 4 * 1024 * 1024) {
      await response.body?.cancel();
      throw new Error("Invalid font size");
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4 * 1024 * 1024) {
        await reader.cancel();
        throw new Error("Oversized font");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    const hash = await digest(bytes);
    if (!slice.sha256 || hash === slice.sha256) {
      await cache(slice.url, { bytes, digest: hash }).catch(() => undefined);
      return bytes;
    }
  }
  throw new Error("Font integrity check failed");
}

async function loadDecoder() {
  const { load, ...features } = await import("@braccato/core");
  if (!("decodeWebFont" in features) || typeof features.decodeWebFont !== "function")
    throw new Error("Font decoder unavailable");
  await load(chrome.runtime.getURL("wasm/renderer.wasm"));
  return features.decodeWebFont;
}

let decoder: ReturnType<typeof loadDecoder> | undefined;

async function resolveSlice(id: string): Promise<Slice> {
  if (isThemeFont(id)) return { url: id };
  const match = /^(jp|kr|sc|tc)-(\d{1,3})$/.exec(id);
  if (!match && !/^[a-z]+(?:-ext)?$/.test(id)) throw new Error("Invalid font slice");
  const script = match?.[1] ?? "scripts";
  const number = match?.[2] ?? id;
  let index = indexes.get(script);
  if (!index) {
    index = fetch(chrome.runtime.getURL(`fonts/lyrics/${script}-urls.json`)).then(response => response.json());
    indexes.set(script, index);
    void index.catch(() => indexes.delete(script));
  }
  const slices = await index;
  if (!Object.hasOwn(slices, number)) throw new Error("Unknown font slice");
  return slices[number];
}

async function loadSlice(id: string) {
  const slice = await resolveSlice(id);
  const key = "ttf:" + slice.url;
  const hit = await cached(key);
  if (hit) return base64(hit);
  const compressed = (await cached(slice.url, slice.sha256)) ?? (await download(slice));
  decoder ??= loadDecoder().catch(error => {
    decoder = undefined;
    throw error;
  });
  const decode = await decoder;
  let bytes;
  try {
    const header = new DataView(compressed.buffer, compressed.byteOffset, compressed.byteLength);
    if (header.getUint32(0) !== 0x774f4632) throw new Error("Expected WOFF2");
    if (header.getUint32(16) > 8 * 1024 * 1024) throw new Error("Oversized font");
    bytes = new Uint8Array(decode(compressed));
  } catch (error) {
    await cache(slice.url, null).catch(() => undefined);
    throw error;
  }
  await cache(key, { bytes, digest: await digest(bytes) }).catch(() => undefined);
  return base64(bytes);
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.action !== "lyricFont" || typeof message.id !== "string") return;
  const id = message.id;
  const request = pending.get(id) ?? loadSlice(id).finally(() => pending.delete(id));
  pending.set(id, request);
  void request.then(respond, error => {
    warnBackground("Lyric font unavailable", error);
    respond(null);
  });
  return true;
});
