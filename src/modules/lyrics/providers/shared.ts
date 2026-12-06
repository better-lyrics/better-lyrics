import {
  LYRIC_SOURCE_KEYS,
  LYRICS_CACHE_TTL_MS,
  LYRICS_NEGATIVE_CACHE_TTL_MS,
  PROVIDER_CONFIGS,
  PROVIDER_SWITCHED_LOG,
} from "@constants";
import { getTransientStorage, setTransientStorage } from "@core/storage";
import unified from "./unified";
import ytLyrics, { type YTLyricSourceResult } from "./yt";
import { ytCaptions } from "./ytCaptions";
import unison, { type UnisonData } from "@modules/lyrics/providers/unison";
import { mergePreferredProviders } from "./providerList";
import { logCore, logError } from "@core/logger";
import { fingerprintLyrics, FINGERPRINT_PREFIX, type LyricFingerprint } from "@modules/lyrics/fingerprint";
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
  lyricSourceFiller: (providerParameters: ProviderParameters) => Promise<void>;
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
  /** The blf1 fingerprint of the parsed lines, added once the result is fetched. */
  fingerprint?: LyricFingerprint;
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
  signal: AbortSignal;
  /** The ranked selection flag as this play read it; read again where a request has none. */
  rankedSelection?: boolean;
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

export function initProviders(): void {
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

  chrome.storage.sync.get({ preferredProviderList: null }, function (items) {
    updateProvidersList(items.preferredProviderList as string[] | null);
  });
}

const sourceKeyToFillFn = {
  "binimum-richsynced": (p: ProviderParameters) => unified(p, "binimum-richsynced"),
  "binimum-synced": (p: ProviderParameters) => unified(p, "binimum-synced"),
  "spicy-richsynced": (p: ProviderParameters) => unified(p, "spicy-richsynced"),
  "spicy-synced": (p: ProviderParameters) => unified(p, "spicy-synced"),
  "bLyrics-richsynced": (p: ProviderParameters) => unified(p, "bLyrics-richsynced"),
  "bLyrics-synced": (p: ProviderParameters) => unified(p, "bLyrics-synced"),
  "unison-richsynced": unison,
  "unison-wordsynced": unison,
  "unison-synced": unison,
  "unison-plain": unison,
  "lrclib-synced": (p: ProviderParameters) => unified(p, "lrclib-synced"),
  "lrclib-plain": (p: ProviderParameters) => unified(p, "lrclib-plain"),
  "yt-captions": ytCaptions,
  "yt-lyrics": ytLyrics,
  "legato-synced": (p: ProviderParameters) => unified(p, "legato-synced"),
  "portato-richsynced": (p: ProviderParameters) => unified(p, "portato-richsynced"),
  metadata: (p: ProviderParameters) => unified(p, "metadata" as LyricSourceKey),
} as const;

export type LyricSourceKey = Readonly<keyof typeof sourceKeyToFillFn>;

export function newSourceMap(): SourceMapType {
  function mapValues<T extends object, U>(obj: T, fn: (value: T[keyof T], key: keyof T) => U): { [K in keyof T]: U } {
    return Object.fromEntries(
      Object.entries(obj).map(([key, value]) => [key, fn(value as T[keyof T], key as keyof T)])
    ) as { [K in keyof T]: U };
  }

  return mapValues(sourceKeyToFillFn, filler => ({
    filled: false,
    lyricSourceResult: null,
    resultCached: false,
    lyricSourceFiller: filler,
  }));
}

/** Unison keeps one cache entry per song (see unison.ts) so a changed lyric can move between its keys. */
const usesPerKeyCache = (provider: LyricSourceKey) => !provider.startsWith("unison");

export async function saveLyricsToCache(providerParameters: ProviderParameters, provider: LyricSourceKey) {
  let source = providerParameters.sourceMap[provider];
  if (!usesPerKeyCache(provider)) return;
  if (source.filled && !source.resultCached && !source.lyricSourceResult && provider !== "metadata") {
    source.resultCached = true;
    const cacheKey = `blyrics_${providerParameters.videoId}_${provider}`;
    await setTransientStorage(
      cacheKey,
      JSON.stringify({ version: LYRIC_CACHE_VERSION, missing: true }),
      LYRICS_NEGATIVE_CACHE_TTL_MS
    );
    return;
  }

  if (
    source.filled &&
    !source.resultCached &&
    source.lyricSourceResult &&
    source.lyricSourceResult.cacheAllowed !== false
  ) {
    source.resultCached = true;
    const cacheKey = `blyrics_${providerParameters.videoId}_${provider}`;
    let versionedData = {
      version: LYRIC_CACHE_VERSION,
      ...source.lyricSourceResult,
    };
    await setTransientStorage(cacheKey, JSON.stringify(versionedData), LYRICS_CACHE_TTL_MS);
  }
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
  const request = fetchLyrics(providerParameters, sourceName)
    .then(result => attachFingerprint(sourceName, result))
    .finally(() => inFlight.delete(lyricSource));
  inFlight.set(lyricSource, request);
  return request;
}

const SYNC_TYPE_BY_KEY = new Map(PROVIDER_CONFIGS.map(config => [config.key, config.syncType]));

/** Every result is fingerprinted after parsing, cached ones included, so it can be ranked and voted on. */
async function attachFingerprint(
  sourceName: LyricSourceKey,
  result: LyricSourceResult | null
): Promise<LyricSourceResult | null> {
  const syncType = SYNC_TYPE_BY_KEY.get(sourceName);
  if (!result?.lyrics?.length || !syncType) return result;
  const cached = result.fingerprint;
  if (typeof cached?.id === "string" && cached.id.startsWith(FINGERPRINT_PREFIX) && cached.syncType === syncType) {
    return result;
  }
  try {
    result.fingerprint = await fingerprintLyrics(syncType, result.lyrics);
  } catch (err) {
    logError("Fingerprinting failed", sourceName, err);
  }
  return result;
}

/** Resolves once any request already made for this source has finished, without starting one. */
export function settledLyrics(providerParameters: ProviderParameters, sourceName: LyricSourceKey): Promise<unknown> {
  return inFlight.get(providerParameters.sourceMap[sourceName]) ?? Promise.resolve();
}

async function fetchLyrics(
  providerParameters: ProviderParameters,
  sourceName: LyricSourceKey
): Promise<LyricSourceResult | null> {
  let lyricSource = providerParameters.sourceMap[sourceName];
  if (!lyricSource.filled) {
    // Check cache first
    const cacheKey = `blyrics_${providerParameters.videoId}_${sourceName}`;
    const cachedData = usesPerKeyCache(sourceName) ? await getTransientStorage(cacheKey) : null;
    if (cachedData) {
      const data = JSON.parse(cachedData);
      if (data && data.version && data.version === LYRIC_CACHE_VERSION) {
        lyricSource.filled = true;
        lyricSource.resultCached = true;
        if (data.missing === true) {
          lyricSource.lyricSourceResult = null;
          return null;
        }
        lyricSource.lyricSourceResult = data;
        return data;
      }
    }

    await lyricSource.lyricSourceFiller(providerParameters);
  }

  // Save result to cache for each provider
  await Promise.allSettled(
    defaultPreferredProviderList.map(async provider => {
      await saveLyricsToCache(providerParameters, provider);
    })
  );

  return lyricSource.lyricSourceResult;
}
