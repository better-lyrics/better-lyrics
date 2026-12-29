import {
  LYRIC_SOURCE_KEYS,
  LYRICS_CACHE_TTL_MS,
  LYRICS_NEGATIVE_CACHE_TTL_MS,
  PROVIDER_CONFIGS,
  PROVIDER_SWITCHED_LOG,
} from "@constants";
import { peekTransientStorage, setTransientEntries, type TransientEntry } from "@core/storage";
import unified, { type MANAGED_KEYS } from "@modules/lyrics/providers/unified";
import ytLyrics, { type YTLyricSourceResult } from "@modules/lyrics/providers/yt";
import { ytCaptions } from "@modules/lyrics/providers/ytCaptions";
import unison, { type UNISON_KEYS, type UnisonData } from "@modules/lyrics/providers/unison";
import { mergePreferredProviders } from "@modules/lyrics/providers/providerList";
import { logCore } from "@core/logger";
/** Current version of the lyrics cache format */
const LYRIC_CACHE_VERSION = "2.2.0";

interface AudioTrackData {
  id: string;
  kc: {
    name: string;
    id: string;
    isDefault: boolean;
  };
  captionTracks: {
    languageCode: string;
    languageName: string;
    kind: string;
    name: string;
    displayName: string;
    id: string | null;
    j: boolean;
    isTranslateable: boolean;
    url: string;
    vssId: string;
    isDefault: boolean;
    translationLanguage: string | null;
    xtags: string;
    captionId: string;
  }[];
  C: any;
  xtags: string;
  G: boolean;
  j: any | null;
  B: string;
  captionsInitialState: string;
}

interface LyricSource {
  filled: boolean;
  resultCached: boolean;
  lyricSourceResult: LyricSourceResult | YTLyricSourceResult | null;
}

export interface LyricSourceResult {
  lyrics: Lyric[] | null;
  language?: string | null;
  source: string;
  sourceHref: string;
  musicVideoSynced?: boolean | null;
  cacheAllowed?: boolean;
  album?: string;
  artist?: string;
  song?: string;
  duration?: number;
  songwriters?: string[];
  unisonData?: UnisonData;
  contributors?: LyricContributor[];
}

export interface LyricContributor {
  name: string;
  href: string;
  role: "maker" | "uploader";
}

export type LyricsArray = Lyric[];

export interface Lyric {
  startTimeMs: number;
  words: string;
  durationMs: number;
  key?: string;
  parts?: LyricPart[];
  agent?: string;
  translations?: { [lang: string]: string };
  translation?: { text: string; lang: string }; // old property
  romanization?: string;
  timedRomanization?: LyricPart[];
  isInstrumental?: boolean;
}

export interface LyricPart {
  startTimeMs: number;
  words: string;
  durationMs: number;
  isBackground?: boolean;
  explicit?: boolean;
}

export interface ProviderParameters {
  song: string;
  artist: string;
  duration: number;
  videoId: string;
  audioTrackData: AudioTrackData | null;
  album: string | null;
  sourceMap: SourceMapType;
  alwaysFetchMetadata: boolean;
  /** The queued song can receive YouTube lyrics early. Its timeout starts when playback does. */
  whenPlaying?: Promise<void>;
  signal: AbortSignal;
}

export type SourceMapType = {
  [key in LyricSourceKey]: LyricSource;
};

const defaultPreferredProviderList: LyricSourceKey[] = [...PROVIDER_CONFIGS]
  .sort((a, b) => a.priority - b.priority)
  .map(p => p.key) as LyricSourceKey[];

export function isLyricSourceKey(provider: string): provider is LyricSourceKey {
  return (LYRIC_SOURCE_KEYS as readonly string[]).includes(provider);
}

export let providerPriority: LyricSourceKey[] = [];

let hasInitializedProviders = false;

export function initProviders(preferred: string[] | null): void {
  if (hasInitializedProviders) {
    return;
  }
  hasInitializedProviders = true;
  const updateProvidersList = (preferredProviderList: string[] | null) => {
    const stored = preferredProviderList ?? [...defaultPreferredProviderList];
    const merged = mergePreferredProviders(stored, defaultPreferredProviderList);

    const finalProviderList = merged.filter(isLyricSourceKey);

    logCore(PROVIDER_SWITCHED_LOG, finalProviderList);
    providerPriority = finalProviderList;
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.preferredProviderList) {
      updateProvidersList(changes.preferredProviderList.newValue as string[] | null);
    }
  });

  updateProvidersList(preferred);
}

export type LyricSourceKey = (typeof MANAGED_KEYS)[number] | (typeof UNISON_KEYS)[number] | "yt-captions" | "yt-lyrics";

export function newSourceMap(): SourceMapType {
  const sources = {} as SourceMapType;
  for (const key of [...LYRIC_SOURCE_KEYS, "metadata"] as const) {
    sources[key] = { filled: false, lyricSourceResult: null, resultCached: false };
  }
  return sources;
}

/** Unison keeps one cache entry per song (see unison.ts) so a changed lyric can move between its keys. */
const usesPerKeyCache = (provider: LyricSourceKey) => !provider.startsWith("unison");

// The prefetch and the live view can be reading the same persistent entry.
const cacheReaders = new Map<string, number>();

const missing = JSON.stringify({ version: LYRIC_CACHE_VERSION, missing: true });

export function saveLyricsToCache(params: ProviderParameters, providers: readonly LyricSourceKey[]): Promise<void> {
  const batch: TransientEntry[] = [];
  for (const key of providers) {
    const source = params.sourceMap[key];
    if (!usesPerKeyCache(key) || !source.filled || source.resultCached) continue;
    const result = source.lyricSourceResult;
    if (result?.cacheAllowed === false) continue;
    const cacheKey = `blyrics_${params.videoId}_${key}`;
    if (!result && (key === "metadata" || cacheReaders.has(cacheKey))) continue;
    const value = result ? JSON.stringify({ version: LYRIC_CACHE_VERSION, ...result }) : missing;
    source.resultCached = true;
    batch.push([cacheKey, value, result ? LYRICS_CACHE_TTL_MS : LYRICS_NEGATIVE_CACHE_TTL_MS]);
  }
  return setTransientEntries(batch);
}

/** Cancelling a join releases only that caller. The stream owner wakes everyone when it stops. */
export function waitForProvider(waiters: Set<() => void>, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (!signal) {
      waiters.add(resolve);
      return;
    }
    const done = () => {
      waiters.delete(done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    waiters.add(done);
    signal.addEventListener("abort", done, { once: true });
  });
}

const inFlight = new WeakMap<LyricSource, Promise<LyricSourceResult | null>>();

/**
 * @param providerParameters
 * @param sourceName
 */
export function getLyrics(
  providerParameters: ProviderParameters,
  sourceName: LyricSourceKey
): Promise<LyricSourceResult | null> {
  // Providers are asked concurrently, so a second ask for the same source joins the first.
  const lyricSource = providerParameters.sourceMap[sourceName];
  const pending = inFlight.get(lyricSource);
  if (pending) return pending;
  const request = fetchLyrics(providerParameters, sourceName).finally(() => inFlight.delete(lyricSource));
  inFlight.set(lyricSource, request);
  return request;
}

/** Resolves once any request already made for this source has finished, without starting one. */
export function settledLyrics(providerParameters: ProviderParameters, sourceName: LyricSourceKey): Promise<unknown> {
  return inFlight.get(providerParameters.sourceMap[sourceName]) ?? Promise.resolve();
}

// Let the first provider answer immediately. Batch the others starting in the same turn
// so a large cache hit cannot delay the first result or leak into a later refresh.
let reads: { keys: Set<string>; entries: Promise<Record<string, unknown>> } | undefined;

function cachedSource(key: string) {
  if (!reads) {
    const keys = new Set<string>();
    const entries = Promise.resolve().then(() => {
      reads = undefined;
      return keys.size ? chrome.storage.local.get([...keys]) : {};
    });
    reads = { keys, entries };
    return peekTransientStorage(key, false);
  }
  reads.keys.add(key);
  return peekTransientStorage(key, false, reads.entries);
}

async function fetchLyrics(
  providerParameters: ProviderParameters,
  sourceName: LyricSourceKey
): Promise<LyricSourceResult | null> {
  const source = providerParameters.sourceMap[sourceName];
  if (source.filled || providerParameters.signal.aborted) return source.lyricSourceResult;

  if (usesPerKeyCache(sourceName)) {
    const key = `blyrics_${providerParameters.videoId}_${sourceName}`;
    cacheReaders.set(key, (cacheReaders.get(key) ?? 0) + 1);
    const cached = await cachedSource(key);
    const remaining = cacheReaders.get(key)! - 1;
    if (remaining) cacheReaders.set(key, remaining);
    else cacheReaders.delete(key);
    // Live lyrics win. A stream ending without this provider must still allow
    // its already-started cache read to finish before storing a miss.
    if (source.lyricSourceResult || providerParameters.signal.aborted) return source.lyricSourceResult;
    if (cached?.value) {
      try {
        const data = JSON.parse(cached.value);
        if (data?.version === LYRIC_CACHE_VERSION) {
          source.filled = source.resultCached = true;
          source.lyricSourceResult = data.missing === true ? null : data;
          return source.lyricSourceResult;
        }
      } catch (error) {
        logCore(error);
      }
    }
    if (source.filled) {
      void saveLyricsToCache(providerParameters, [sourceName]);
      return null;
    }
  }

  if (!usesPerKeyCache(sourceName)) await unison(providerParameters);
  else if (sourceName === "yt-lyrics" || sourceName === "yt-captions") {
    if (sourceName === "yt-lyrics") await ytLyrics(providerParameters);
    else await ytCaptions(providerParameters);
    await saveLyricsToCache(providerParameters, [sourceName]);
  } else await unified(providerParameters, sourceName);
  return source.lyricSourceResult;
}
