import { OFFSET_STORAGE_PREFIX } from "@constants";
import { AppState } from "@core/appState";
import { getTransientStorage, setPersistentEntries, setStorage } from "@core/storage";
import { retickMainView } from "@modules/ui/mainLyricsView";
import { publishSecondaryViews } from "@modules/ui/secondaryViews";

export const OFFSET_STEP = 0.1;
export const OFFSET_STEP_LARGE = 0.5;

const OFFSET_PERSIST_DELAY = 400;

// Every offset change moves the lyrics in both views, so each one re-renders the side panel and
// hands the floating window the offsets its own tick reads.
function renderOffsetChange(): void {
  // A source change can reset its offset while the replacement is still being injected.
  if (!AppState.parsedLyrics) return;
  retickMainView();
  publishSecondaryViews();
}

function offsetKey(videoId: string, source: string): string {
  return `${OFFSET_STORAGE_PREFIX}${videoId}_${source}`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function applyLyricOffset(value: number): void {
  AppState.lyricOffset = round1(value);
  refreshOffsetIndicator();
  renderOffsetChange();
}

// Global + per-sync-type trims are user settings persisted to chrome.storage.sync; they stack
// on top of the per-(video,source) nudge in animationEngine. Writes are debounced to stay
// under sync's write-per-minute quota.
export type GlobalOffsetKey = "globalLyricOffset" | "richsyncOffsetTrim" | "lineOffsetTrim";

const SYNC_PERSIST_DELAY = 400;
let syncPersistTimer: ReturnType<typeof setTimeout> | null = null;

function flushGlobalOffsets(): void {
  if (syncPersistTimer === null) return;
  clearTimeout(syncPersistTimer);
  syncPersistTimer = null;
  setStorage({
    globalLyricOffset: AppState.globalLyricOffset,
    richsyncOffsetTrim: AppState.richsyncOffsetTrim,
    lineOffsetTrim: AppState.lineOffsetTrim,
  });
}

function persistGlobalOffsets(): void {
  if (syncPersistTimer !== null) clearTimeout(syncPersistTimer);
  syncPersistTimer = setTimeout(flushGlobalOffsets, SYNC_PERSIST_DELAY);
}

const globalOffsetListeners = new Set<(key: GlobalOffsetKey, value: number) => void>();

// Lets an open offset dropdown mirror changes driven from elsewhere (the options page) live.
export function onGlobalOffsetChange(fn: (key: GlobalOffsetKey, value: number) => void): () => void {
  globalOffsetListeners.add(fn);
  return () => globalOffsetListeners.delete(fn);
}

function notifyGlobalOffset(key: GlobalOffsetKey): void {
  for (const fn of globalOffsetListeners) fn(key, AppState[key]);
}

export function setGlobalOffsetValue(key: GlobalOffsetKey, value: number): number {
  AppState[key] = round1(value);
  renderOffsetChange();
  notifyGlobalOffset(key);
  persistGlobalOffsets();
  return AppState[key];
}

export function adjustGlobalOffsetValue(key: GlobalOffsetKey, delta: number): number {
  return setGlobalOffsetValue(key, AppState[key] + delta);
}

// Applies values loaded from storage (settings edits arriving via updateSettings) to state and
// any open dropdown, without re-persisting them.
export function applyGlobalOffsets(values: Record<GlobalOffsetKey, number>): void {
  for (const key of ["globalLyricOffset", "richsyncOffsetTrim", "lineOffsetTrim"] as GlobalOffsetKey[]) {
    AppState[key] = round1(values[key]);
    notifyGlobalOffset(key);
  }
  renderOffsetChange();
}

export function resetGlobalOffsets(): void {
  for (const key of ["globalLyricOffset", "richsyncOffsetTrim", "lineOffsetTrim"] as GlobalOffsetKey[]) {
    AppState[key] = 0;
    notifyGlobalOffset(key);
  }
  renderOffsetChange();
  persistGlobalOffsets();
}

// A source switch can land inside the debounce. Keep every edited key readable until its save
// finishes, and serialize batches so an older quota retry cannot overwrite a newer edit.
let pending = new Map<string, number>();
let saving: { batch: Map<string, number>; done: Promise<void> } | undefined;
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let activeRead: symbol | undefined;
let loadedKey: string | undefined;

async function flushOffsets(): Promise<void> {
  clearTimeout(persistTimer);
  while (saving) await saving.done;
  if (!pending.size) return;
  saving = { batch: pending, done: setPersistentEntries(pending) };
  pending = new Map();
  await saving.done;
  saving = undefined;
}

export function initializeOffsets(signal: AbortSignal): void {
  // A tab can switch providers after acknowledging a clear but before options
  // removes the stored keys. Cancel any read of the removed value as well.
  const removed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "local" || !loadedKey || !changes[loadedKey] || changes[loadedKey].newValue !== undefined) return;
    if (pending.has(loadedKey) || saving?.batch.has(loadedKey)) return;
    activeRead = undefined;
    if (AppState.lyricOffset) applyLyricOffset(0);
  };
  const flush = () => {
    flushGlobalOffsets();
    void flushOffsets();
  };
  chrome.storage.onChanged.addListener(removed);
  window.addEventListener("pagehide", flush, { signal });
  signal.addEventListener(
    "abort",
    () => {
      chrome.storage.onChanged.removeListener(removed);
      activeRead = undefined;
      flush();
    },
    { once: true }
  );
}

// Options removes the stored keys once every open tab has discarded its unsaved edits.
export async function clearSongOffsets(): Promise<void> {
  activeRead = undefined;
  clearTimeout(persistTimer);
  pending.clear();
  saving?.batch.clear();
  if (AppState.lyricOffset) applyLyricOffset(0);
  await saving?.done;
}

export async function loadSavedOffset(videoId: string | null, source: string | null): Promise<void> {
  activeRead = undefined;
  if (!videoId || !source) return;
  const key = offsetKey(videoId, source);
  const local = pending.get(key) ?? saving?.batch.get(key);
  if (key !== loadedKey && local === undefined && AppState.lyricOffset) applyLyricOffset(0);
  loadedKey = key;
  const signal = AppState.lyricAbortController?.signal;
  const read = (activeRead = Symbol());
  const saved = local ?? (await getTransientStorage(key));
  if (activeRead !== read) return;
  activeRead = undefined;
  if (signal?.aborted || AppState.lastLoadedVideoId !== videoId || AppState.currentProviderKey !== source) return;
  const value = typeof saved === "number" && Number.isFinite(saved) ? saved : 0;
  if (value !== AppState.lyricOffset) applyLyricOffset(value);
}

function setLyricOffset(value: number): void {
  // The player can move to a new song while the dock still belongs to the previous one.
  if (AppState.lastVideoId && AppState.lastVideoId !== AppState.lastLoadedVideoId) return;
  activeRead = undefined;
  applyLyricOffset(value);
  const { lastLoadedVideoId, currentProviderKey } = AppState;
  if (!lastLoadedVideoId || !currentProviderKey) return;
  pending.set(offsetKey(lastLoadedVideoId, currentProviderKey), AppState.lyricOffset);
  clearTimeout(persistTimer);
  persistTimer = setTimeout(flushOffsets, OFFSET_PERSIST_DELAY);
}

export function adjustLyricOffset(delta: number): void {
  setLyricOffset(AppState.lyricOffset + delta);
}

export function resetLyricOffset(): void {
  if (AppState.lyricOffset === 0 && !activeRead) return;
  setLyricOffset(0);
}

let offsetIndicatorListener: ((value: number) => void) | null = null;

export function onOffsetChange(fn: (value: number) => void): void {
  offsetIndicatorListener = fn;
}

function refreshOffsetIndicator(): void {
  offsetIndicatorListener?.(AppState.lyricOffset);
}
