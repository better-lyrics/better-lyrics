import {
  LYRIC_SOURCE_KEYS,
  OFFSET_STORAGE_PREFIX,
  PROVIDER_CONFIGS,
  type ProviderConfig,
  STORAGE_TRANSIENT_SET_LOG,
  type SyncType,
} from "@constants";
import { syncTypeForLyric } from "@modules/unison/syncType";
import { compressString, decompressPayload, decompressString, isCompressed } from "@core/compression";
import { logCore, logError } from "@core/logger";

/**
 * Keys that should NEVER be deleted by any bulk delete operation.
 * These keys contain critical user data that must persist across cache clears.
 */
const PROTECTED_STORAGE_KEYS = new Set(["userIdentity", "identityRegistered", "userThemeRatings", "keyCertificate"]);

/**
 * Typed wrapper for chrome.storage.local.get that casts results to expected type.
 */
export async function getLocalStorage<T>(keys: string | string[] | null): Promise<T> {
  return (await chrome.storage.local.get(keys as string[])) as unknown as T;
}

async function localStorageKeys(): Promise<string[]> {
  const local = chrome.storage.local;
  return typeof local.getKeys === "function" ? local.getKeys() : Object.keys(await local.get(null));
}

export async function removeLocalKeysMatching(matches: (key: string) => boolean): Promise<number> {
  const keys = (await localStorageKeys()).filter(key => matches(key) && !PROTECTED_STORAGE_KEYS.has(key));
  if (keys.length) await chrome.storage.local.remove(keys);
  return keys.length;
}

/**
 * Typed wrapper for chrome.storage.sync.get that casts results to expected type.
 */
export async function getSyncStorage<T>(keys: string | string[] | null): Promise<T> {
  return (await chrome.storage.sync.get(keys as string[])) as unknown as T;
}

export const STORE_THEME_PREFIX = "store:";

/** Null once edited: editing drops themeName but leaves activeStoreTheme set. */
export async function getAppliedStoreThemeId(): Promise<string | null> {
  const { themeName } = await getSyncStorage<{ themeName?: string }>(["themeName"]);
  if (!themeName?.startsWith(STORE_THEME_PREFIX)) return null;
  return themeName.slice(STORE_THEME_PREFIX.length) || null;
}

interface TransientStorageItem {
  type: "transient";
  value: any;
  expiry: number;
}

function isExpired(expiry: number | undefined, now = Date.now()): boolean {
  return Boolean(expiry && now >= expiry);
}

async function loadChunkedStyles(): Promise<string | null> {
  const metadata = await getLocalStorage<{ customCSS_chunked?: boolean; customCSS_chunkCount?: number }>([
    "customCSS_chunked",
    "customCSS_chunkCount",
  ]);

  if (!metadata.customCSS_chunked || !metadata.customCSS_chunkCount) {
    return null;
  }

  const chunkKeys = Array.from({ length: metadata.customCSS_chunkCount }, (_, i) => `customCSS_chunk_${i}`);
  const chunksData = await getLocalStorage<Record<string, string>>(chunkKeys);

  const chunks: string[] = [];
  for (let i = 0; i < metadata.customCSS_chunkCount; i++) {
    const chunk = chunksData[`customCSS_chunk_${i}`];
    if (!chunk) {
      logError(`Missing CSS chunk ${i}`);
      return null;
    }
    chunks.push(chunk);
  }

  return chunks.join("");
}

interface StoredStyles {
  cssStorageType?: "sync" | "local" | "chunked";
  customCSS?: string;
}

// A deterministic gzip stream can keep every chunk except the edited tail.
// Listen once per batch, ignoring cleanup of the previous storage strategy.
export function customCSSChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): boolean {
  if (area === "sync") return !!(changes.customCSS || changes.cssStorageType);
  if (area !== "local") return false;
  return (
    !!changes.customCSS ||
    Object.keys(changes).some(key => key.startsWith("customCSS_chunk") && changes[key].newValue !== undefined)
  );
}

/** An empty theme selects the defaults. A failed read should leave the current theme alone. */
export async function loadCustomCSS(): Promise<string | null> {
  let css: string | null | undefined;
  try {
    const data = await getSyncStorage<StoredStyles>(["cssStorageType", "customCSS"]);
    if (data.cssStorageType === "chunked") css = await loadChunkedStyles();
    else if (data.cssStorageType === "local") css = (await getLocalStorage<StoredStyles>("customCSS")).customCSS;
    else css = data.customCSS;
  } catch (error) {
    logError(error);
    try {
      css =
        (await loadChunkedStyles()) ||
        (await getLocalStorage<StoredStyles>("customCSS")).customCSS ||
        (await getSyncStorage<StoredStyles>("customCSS")).customCSS;
      if (!css) return null;
    } catch (fallbackError) {
      logError(fallbackError);
      return null;
    }
  }

  // The value's own prefix identifies compressed data, even across storage migrations.
  return css === null ? null : decompressPayload(css ?? "");
}

/**
 * Cross-browser storage getter that works with both Chrome and Firefox.
 *
 * @param {Object|string} key - Storage key or object with default values
 * @param {Function} callback - Callback function to handle the retrieved data
 */
export function getStorage(
  key: string | string[] | { [key: string]: any },
  callback: (items: { [key: string]: any }) => void
): void {
  chrome.storage.sync.get(key, callback);
}

/**
 * Cross-browser storage setter that works with both Chrome and Firefox.
 *
 * @param {Object} items - Key/value pairs to persist
 */
export function setStorage(items: { [key: string]: any }): void {
  chrome.storage.sync.set(items);
}

export async function peekTransientStorage(
  key: string,
  includeExpired = true,
  entries?: Promise<Record<string, unknown>>
): Promise<{ value: any; expired: boolean } | null> {
  try {
    const result = await (entries ?? chrome.storage.local.get(key));
    const item = result[key] as TransientStorageItem | undefined;

    if (!item) return null;

    const expired = isExpired(item.expiry);
    if (expired && !includeExpired) return null;
    const { value } = item;
    return { value: typeof value === "string" ? await decompressPayload(value) : value, expired };
  } catch (error) {
    logError(error);
    return null;
  }
}

export async function getTransientStorage(key: string): Promise<any | null> {
  return (await peekTransientStorage(key, false))?.value ?? null;
}

function storageItem(value: unknown, expiry: number): TransientStorageItem {
  // A gzip header and base64 padding alone can outweigh a missing-provider marker.
  if (typeof value === "string" && (value.length >= 64 || isCompressed(value))) value = compressString(value);
  return { type: "transient", value, expiry };
}

export type TransientEntry = [key: string, value: unknown, ttl: number];

export function setTransientStorage(...entry: TransientEntry): Promise<void> {
  return setTransientEntries([entry]);
}

export async function setTransientEntries(entries: TransientEntry[]): Promise<void> {
  if (!entries.length) return;
  try {
    const now = Date.now();
    const updates: Record<string, TransientStorageItem> = {};
    for (const [key, value, ttl] of entries) updates[key] = storageItem(value, now + ttl);
    await chrome.storage.local.set(updates);
    for (const [key] of entries) logCore(STORAGE_TRANSIENT_SET_LOG, key);
  } catch (error) {
    logError(error);
  }
}

export async function setPersistentEntries(
  entries: Iterable<[string, unknown]>,
  current?: () => boolean
): Promise<void> {
  try {
    const items: Record<string, TransientStorageItem> = {};
    for (const [key, value] of entries) items[key] = storageItem(value, 0);
    try {
      await chrome.storage.local.set(items);
    } catch (error) {
      // An offset or pin must not wait for the next scheduled purge.
      if (!/quota/i.test(String(error))) throw error;
      await purgeExpiredKeys();
      if (current && !current()) return;
      await chrome.storage.local.set(items);
    }
  } catch (error) {
    logError(error);
  }
}

export function setPersistentStorage(key: string, value: unknown, current?: () => boolean): Promise<void> {
  return setPersistentEntries([[key, value]], current);
}

const LYRIC_CACHE_PREFIX = "blyrics_";
// Unison keeps one entry per song for its four sources.
const CACHE_SOURCES = new Set<string>([...LYRIC_SOURCE_KEYS, "metadata", "unison"]);

interface LyricCacheKey {
  videoId: string;
  source: string;
}

function parseLyricCacheKey(key: string): LyricCacheKey | null {
  if (!key.startsWith(LYRIC_CACHE_PREFIX)) return null;
  // Video IDs may include underscores. Provider keys never do.
  const split = key.lastIndexOf("_");
  if (split <= LYRIC_CACHE_PREFIX.length) return null;
  const source = key.slice(split + 1);
  return CACHE_SOURCES.has(source) ? { videoId: key.slice(LYRIC_CACHE_PREFIX.length, split), source } : null;
}

function isLyricCacheKey(key: string): boolean {
  return parseLyricCacheKey(key) !== null;
}

const LYRIC_CACHE_KEY_SHAPE = /^blyrics_[\w-]{11}_[a-zA-Z-]+$/;

function isRetiredLyricCacheKey(key: string): boolean {
  return LYRIC_CACHE_KEY_SHAPE.test(key) && !isLyricCacheKey(key);
}

// -- Storage breakdown --------------------------

export type StorageCategory = "lyrics" | "themes" | "offsets" | "other";

const THEME_STORAGE_KEYS = new Set([
  "storeThemeIndex",
  "customThemes",
  "customCSS",
  "customCSS_chunked",
  "customCSS_chunkCount",
  "cssCompressed",
  "userThemeRatings",
  "userThemeInstalls",
  "blyrics_featured_themes",
]);
const THEME_STORAGE_PREFIXES = ["storeTheme:", "customCSS_chunk_"];

export function storageCategoryForKey(key: string, lyric = parseLyricCacheKey(key)): StorageCategory {
  if (lyric) return "lyrics";
  if (THEME_STORAGE_KEYS.has(key) || THEME_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix))) return "themes";
  if (key.startsWith(OFFSET_STORAGE_PREFIX)) return "offsets";
  return "other";
}

const PROVIDER_BY_KEY = new Map<string, ProviderConfig>(PROVIDER_CONFIGS.map(config => [config.key, config]));
const MISS_PAYLOAD_MAX_CHARS = 512;

function isMissEntry(item: unknown, misses: Set<string>): boolean {
  const value = (item as { value?: unknown } | null)?.value;
  if (typeof value !== "string" || value.length > MISS_PAYLOAD_MAX_CHARS) return false;
  try {
    if (misses.has(value)) return true;
    if (JSON.parse(decompressString(value))?.missing !== true) return false;
    misses.add(value);
    return true;
  } catch {
    return false;
  }
}

function unisonCacheProvider(item: unknown): ProviderConfig | undefined {
  const value = (item as { value?: unknown } | null)?.value;
  if (typeof value !== "string") return undefined;
  try {
    const cachedLyric = JSON.parse(decompressString(value))?.lookup?.data;
    if (!cachedLyric?.lyrics) return undefined;
    const syncType = syncTypeForLyric(cachedLyric.syncType, cachedLyric.format);
    return PROVIDER_CONFIGS.find(config => config.key.startsWith("unison-") && config.syncType === syncType);
  } catch {
    return undefined;
  }
}

interface CachedSong {
  videoId: string;
  provider: ProviderConfig;
  expiry?: number;
}

function cachedSong({ videoId, source }: LyricCacheKey, item: unknown, misses: Set<string>): CachedSong | undefined {
  const expiry = (item as Partial<TransientStorageItem> | null)?.expiry;
  if (isExpired(expiry)) return;
  const provider = source === "unison" ? unisonCacheProvider(item) : PROVIDER_BY_KEY.get(source);
  if (!provider || (source !== "unison" && isMissEntry(item, misses))) return;
  return { videoId, provider, expiry };
}

function summarize(songs: Iterable<CachedSong>) {
  const best = new Map<string, ProviderConfig>();
  const now = Date.now();
  for (const { videoId, provider, expiry } of songs) {
    if (isExpired(expiry, now)) continue;
    const current = best.get(videoId);
    if (!current || provider.priority < current.priority) best.set(videoId, provider);
  }
  const bySyncType: Record<SyncType, number> = { syllable: 0, word: 0, line: 0, unsynced: 0 };
  for (const { syncType } of best.values()) bySyncType[syncType]++;
  return { songs: best.size, bySyncType };
}

export interface StorageBreakdown {
  lyrics: ReturnType<typeof summarize>;
  bytes: Record<StorageCategory, number>;
  totalBytes: number;
}

const STORAGE_CATEGORIES: StorageCategory[] = ["lyrics", "themes", "offsets", "other"];

function storageIndex(canMeasure: boolean) {
  const keys = {
    lyrics: new Map<string, number>(),
    themes: new Map<string, number>(),
    offsets: new Map<string, number>(),
    other: new Map<string, number>(),
  };
  const songs = new Map<string, CachedSong>();
  const sizes: Partial<Record<StorageCategory, number>> = {};
  function set(key: string, value: unknown, misses: Set<string>) {
    const lyric = parseLyricCacheKey(key);
    const group = storageCategoryForKey(key, lyric);
    const entries = keys[group];
    const estimate = canMeasure || value === undefined ? 0 : key.length + JSON.stringify(value).length;
    if (canMeasure) delete sizes[group];
    else sizes[group] = (sizes[group] ?? 0) + estimate - (entries.get(key) ?? 0);
    if (value === undefined) entries.delete(key);
    else entries.set(key, estimate);
    if (lyric) {
      const song = value === undefined ? undefined : cachedSong(lyric, value, misses);
      if (song) songs.set(key, song);
      else songs.delete(key);
    }
  }
  return { keys, songs, sizes, set };
}

// Retain keys, expiry and byte counts in the visible popup. A change during a read invalidates that read.
export class StorageStats {
  index?: ReturnType<typeof storageIndex>;
  revision = 0;

  update(changes: Record<string, chrome.storage.StorageChange>): void {
    this.revision++;
    if (!this.index) return;
    const misses = new Set<string>();
    for (const [key, { newValue }] of Object.entries(changes)) this.index.set(key, newValue, misses);
  }
}

/** The options page measures the live local store and refreshes on local changes. */
export async function getStorageBreakdown(stats?: StorageStats): Promise<StorageBreakdown> {
  const local = chrome.storage.local;
  const canMeasure = typeof local.getBytesInUse === "function";
  const start = stats?.revision;
  const index = stats?.index ?? storageIndex(canMeasure);
  if (!stats?.index) {
    const items = await local.get(null);
    const misses = new Set<string>();
    for (const key of Object.keys(items)) index.set(key, items[key], misses);
  }
  const bytes = { lyrics: 0, themes: 0, offsets: 0, other: 0 };
  const lyrics = summarize(index.songs.values());
  await Promise.all(
    STORAGE_CATEGORIES.map(async group => {
      const entries = index.keys[group];
      if (entries.size) bytes[group] = index.sizes[group] ?? (await local.getBytesInUse([...entries.keys()]));
    })
  );
  if (stats && start === stats.revision) {
    Object.assign(index.sizes, bytes);
    stats.index = index;
  }
  return { lyrics, bytes, totalBytes: Object.values(bytes).reduce((a, b) => a + b, 0) };
}

export function clearLyricCache(): Promise<number> {
  return removeLocalKeysMatching(isLyricCacheKey);
}

export async function clearSongCache(videoId: string): Promise<void> {
  if (!videoId) return;
  try {
    const prefix = `${LYRIC_CACHE_PREFIX}${videoId}_`;
    await removeLocalKeysMatching(key => key.startsWith(prefix));
  } catch (error) {
    logError(error);
  }
}

let purging: Promise<void> | undefined;

export function purgeExpiredKeys(): Promise<void> {
  return (purging ??= removeExpiredKeys()
    .catch(logError)
    .finally(() => {
      purging = undefined;
    }));
}

async function removeExpiredKeys(): Promise<void> {
  const now = Date.now();
  const expiredKeys = (items: Record<string, unknown>) =>
    Object.keys(items).filter(
      key =>
        key.startsWith(LYRIC_CACHE_PREFIX) &&
        (isExpired((items[key] as TransientStorageItem | null)?.expiry, now) || isRetiredLyricCacheKey(key))
    );
  const candidates = expiredKeys(await chrome.storage.local.get(null));
  if (!candidates.length) return;
  // A playing tab may have refreshed a result while the full store was being read.
  const expired = expiredKeys(await chrome.storage.local.get(candidates));
  if (expired.length) await chrome.storage.local.remove(expired);
}

/**
 * Returns stats for saved per-song lyric offsets: how many are stored.
 *
 * @returns {Promise<{count: number}>} Offset storage statistics
 */
export async function getOffsetInfo(): Promise<{ count: number }> {
  try {
    const keys = await localStorageKeys();
    return { count: keys.filter(key => key.startsWith(OFFSET_STORAGE_PREFIX)).length };
  } catch (error) {
    logError(error);
    return { count: 0 };
  }
}

/**
 * Removes every saved per-song lyric offset from local storage.
 *
 * @returns {Promise<number>} The number of offsets removed
 */
export async function clearAllOffsets(): Promise<number> {
  try {
    return await removeLocalKeysMatching(key => key.startsWith(OFFSET_STORAGE_PREFIX));
  } catch (error) {
    logError(error);
    return 0;
  }
}
