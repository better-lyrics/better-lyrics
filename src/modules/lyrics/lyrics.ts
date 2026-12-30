import type { Rule } from "@core/lyricsTheme/program";
/**
 * @fileoverview Main lyrics handling module for
 * Manages lyrics fetching, caching, processing, and rendering.
 */

import { FETCH_LYRICS_LOG, LYRICS_TAB_HIDDEN_LOG, SEEK_EVENT, SERVER_ERROR_LOG, TAB_HEADER_CLASS } from "@constants";
import { AppState, type PlayerDetails, reloadLyrics } from "@core/appState";
import { t } from "@core/i18n";
import { type LineData, type LyricsData, prepareLyrics, processLyrics } from "@modules/lyrics/injectLyrics";
import {
  cleanup,
  flushLoader,
  hideLoader,
  refreshDockSources,
  refreshShownUnisonData,
  renderLoader,
} from "@modules/ui/dom";
import { isLyricsWantedOffTab, publishSecondaryViews } from "@modules/ui/secondaryViews";
import type { Lyric, LyricSourceResult, ProviderParameters, SourceMapType } from "./providers/shared";
import {
  isUnisonKey,
  keepsPin,
  loadProviderPin,
  orderByPin,
  pinnedVariants,
  pinWithVote,
  saveProviderPin,
  type UnisonLyric,
  unisonOverride,
  unisonRanksAbove,
} from "@modules/lyrics/providerPin";
import { getLyrics, type LyricSourceKey, newSourceMap, providerPriority, settledLyrics } from "./providers/shared";
import { setUnisonListeners, waitForUnison } from "@modules/lyrics/providers/unison";
import { createSelection, type Selection } from "@modules/lyrics/selection";
import { agreeingKeys, lyricsMatch } from "@modules/lyrics/sourceAgreement";
import { awaitUnifiedStream } from "./providers/unified";
import type { YTLyricSourceResult } from "./providers/yt";
import {
  getPrefetchSong,
  getSongAlbum,
  getSongMetadata,
  type SegmentMap,
  type VideoMetadata,
} from "@modules/lyrics/requestSniffer/requestSniffer";
import { getSegmentMapTimeShiftMs, retimeToSegmentMap } from "@modules/lyrics/segmentMap";
import { clearCache as clearTranslationCache } from "./translation";
import { mainView } from "@modules/ui/mainLyricsView";
import { resetPlaybackClock, resumeAllAutoscroll } from "@modules/ui/lyricsRenderer";
import { fullscreen, matchedViewport, viewportQueries, instrumentalFilter, sourceSync } from "@core/lyricsTheme/state";
import { warmLyricFonts } from "@modules/ui/rendererWasm";
import { logCore, logError } from "@core/logger";

let filterRules: Rule[] = [];
let playing = false;
let filterQueries = new Map<string, MediaQueryList>();
let hdrDisplay = false;
let hiddenInstrumentals = instrumentalFilter([], false, false);

function onViewportChange() {
  refreshInstrumentalFilter();
}

export function refreshInstrumentalFilter({
  hdr = hdrDisplay,
  isPlaying = playing,
  rules = filterRules,
}: {
  hdr?: boolean;
  isPlaying?: boolean;
  rules?: Rule[];
} = {}) {
  hdrDisplay = hdr;
  playing = isPlaying;
  if (rules !== filterRules) {
    for (const query of filterQueries.values()) query.removeEventListener("change", onViewportChange);
    filterRules = rules;
    filterQueries = viewportQueries(rules, window);
    for (const query of filterQueries.values()) query.addEventListener("change", onViewportChange);
  }
  const next = instrumentalFilter(rules, playing, fullscreen(document), matchedViewport(filterQueries), hdr);
  if (next.size === hiddenInstrumentals.size && [...next].every(sync => hiddenInstrumentals.has(sync))) return;
  hiddenInstrumentals = next;
  if (activeSession && !activeSession.signal.aborted) activeSession.selection.refreshVisibility();
}

/** The song whose lyrics are being chosen or shown; late Unison answers are fed back into it. */
interface Session {
  videoId: string;
  signal: AbortSignal;
  selection: Selection<LyricSourceKey, LyricSourceResult>;
  refreshUnison: () => Promise<void>;
}
let activeSession: Session | null = null;
let queued: ReturnType<typeof startRequest> | null = null;

setUnisonListeners({
  onLyricsChanged: videoId => {
    if (queued?.videoId === videoId) {
      if (queued.session) void queued.session.refreshUnison();
      else cancelPrefetch();
    }
    const session = activeSession;
    if (!session || session.videoId !== videoId || session.signal.aborted) return;
    logCore("Unison lyrics changed, re-evaluating");
    void session.refreshUnison();
  },
  onDetailsChanged: refreshShownUnisonData,
});

export function seekPlayer(timeS: number): void {
  logCore(`Seeking to ${timeS.toFixed(2)}s`);
  document.dispatchEvent(new CustomEvent(SEEK_EVENT, { detail: timeS }));
  resumeAllAutoscroll();
}

function isInstrumentalOnly(lyrics: Lyric[]): boolean {
  if (lyrics.length !== 1) return false;
  return /^\[?instrumental\s*only\]?$/i.test(lyrics[0].words.trim());
}

function lyricText(lyrics: Lyric[]): string {
  return lyrics.map(lyric => lyric.words + "\n").join("");
}

function normalizeArtist(artist: string): string {
  return artist.trim().replace(", & ", ", ");
}

export type LyricSourceResultWithMeta = LyricSourceResult & {
  song: string;
  artist: string;
  album: string;
  duration: number;
  videoId: string;
  providerKey?: string;
  playbackVideoId: string;
  songKey: string;
};

/**
 * What a view needs to build its own lyric DOM from scratch: the parsed lines, already timed to the
 * version of the song that is playing, and the language the translation and romanization passes key
 * off. The attribution and dock fields of {@link LyricSourceResultWithMeta} stay out; those are host
 * chrome, not lyrics.
 */
export interface ParsedLyrics {
  lyrics: Lyric[];
  language?: string | null;
  musicVideoSynced?: boolean | null;
}

/**
 * Holds onto the parsed lyrics after injection has consumed them, so a second view can build from
 * the same lines. Runs after {@link processLyrics} because injection calls cleanup(), which clears
 * this alongside the render records. That ordering is also why the floating window is told from
 * here rather than from injectLyrics: the lines it builds from do not exist until now.
 */
function retainParsedLyrics(data: LyricSourceResultWithMeta): void {
  if (!data.lyrics) return;

  AppState.parsedLyrics = {
    lyrics: data.lyrics,
    language: data.language,
    musicVideoSynced: data.musicVideoSynced,
  };
  publishSecondaryViews();
}

function applySegmentMapToLyrics(lyricData: LyricsData | null, lines: readonly LineData[], segmentMap: SegmentMap) {
  if (segmentMap && lyricData) {
    lyricData.isMusicVideoSynced = !lyricData.isMusicVideoSynced;
    // We're sync lyrics using segment map
    const allZero = lyricData.syncType === "none";

    if (!allZero) {
      for (let lyric of lines) {
        lyric.accumulatedOffsetMs = 1000000; // Force resync by setting to a very large value

        let changeS = getSegmentMapTimeShiftMs(segmentMap, lyric.time * 1000) / 1000;
        lyric.time = lyric.time + changeS;
        lyric.lyricElement.dataset.time = String(lyric.time);
        lyric.parts.forEach(part => {
          part.time = part.time + changeS;
        });
      }
    }
  }
}

function recordAvailableProviders(sourceMap: SourceMapType): boolean {
  const collected = providerPriority.filter(key => {
    const result = sourceMap[key]?.lyricSourceResult;
    return !!result && "lyrics" in result && Array.isArray(result.lyrics) && result.lyrics.length > 0;
  });
  const known = new Set([...AppState.availableProviderKeys, ...collected]);
  const next = providerPriority.filter(key => known.has(key));
  const changed = next.length !== AppState.availableProviderKeys.length;
  AppState.availableProviderKeys = next;
  const unison = unisonLyricIn(sourceMap);
  if (unison) AppState.availableUnisonLyricsId = unison.lyricsId;
  return changed;
}

function unisonLyricIn(sourceMap: SourceMapType): (UnisonLyric & { vote: number | null }) | null {
  for (const key of providerPriority) {
    if (!isUnisonKey(key)) continue;
    const data = sourceMap[key]?.lyricSourceResult?.unisonData;
    if (data) return { key, lyricsId: data.lyricsId, vote: data.vote };
  }
  return null;
}

async function resolvePin(
  videoId: string,
  providerParameters: ProviderParameters,
  manual: LyricSourceKey | null
): Promise<LyricSourceKey | null> {
  const stored = manual ? null : await loadProviderPin(videoId);
  const pinned = manual ?? stored?.key ?? null;
  if (!pinned) return null;
  if (!isUnisonKey(pinned) && !(stored && unisonRanksAbove(providerPriority, stored.key))) return pinned;

  const unisonKey = providerPriority.find(isUnisonKey);
  if (!unisonKey) return pinned;
  try {
    await getLyrics(providerParameters, unisonKey);
  } catch (err) {
    logCore(err);
    return pinned;
  }

  const unison = unisonLyricIn(providerParameters.sourceMap);
  const override = stored && unisonOverride(providerPriority, stored, unison);
  if (override && unison) {
    void providerParameters.whenPlaying?.then(() => {
      if (!providerParameters.signal.aborted)
        void saveProviderPin(videoId, { key: override, unisonLyricsId: unison.lyricsId });
    });
    return pinWithVote(override, unison.vote);
  }
  return pinWithVote(pinned, unison?.vote);
}

async function completeSourceProbe(providerParameters: ProviderParameters, signal: AbortSignal): Promise<void> {
  if (!AppState.isControlsDockEnabled || !AppState.isDockSourceEnabled) return;
  try {
    await awaitUnifiedStream(providerParameters.videoId);
    for (const provider of providerPriority) {
      if (signal.aborted) return;
      if (providerParameters.sourceMap[provider].filled) continue;
      try {
        await getLyrics(providerParameters, provider);
      } catch (err) {
        logCore(err);
      }
    }
  } catch (err) {
    logCore(err);
  }
  if (signal.aborted) return;
  if (recordAvailableProviders(providerParameters.sourceMap)) {
    refreshDockSources();
  }
}

async function applyProviderMetadata(params: ProviderParameters): Promise<void> {
  try {
    const meta = await getLyrics(params, "metadata");
    if (meta?.album) params.album = meta.album;
    if (meta?.song) params.song = meta.song;
    if (meta?.artist) params.artist = meta.artist;
    if (meta?.duration) params.duration = meta.duration;
  } catch (err) {
    logCore(err);
  }
}

interface Song {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  isVideo: boolean;
  counterpartVideoId?: string | null;
  segmentMap?: SegmentMap | null;
}

function providerId(song: Song): string {
  return song.isVideo && song.segmentMap && song.counterpartVideoId ? song.counterpartVideoId : song.id;
}

function timedLyrics(song: Song, result: LyricSourceResult) {
  const lines = result.lyrics!;
  if (
    song.segmentMap &&
    song.isVideo !== (result.musicVideoSynced === true) &&
    lines.some(line => line.startTimeMs !== 0)
  ) {
    return { lyrics: retimeToSegmentMap(lines, song.segmentMap, song.duration * 1000), musicVideoSynced: song.isVideo };
  }
  return { lyrics: lines, musicVideoSynced: result.musicVideoSynced };
}

function prepare(song: Song, result: LyricSourceResult) {
  const timed = timedLyrics(song, result);
  return { result, timed, analysis: prepareLyrics(timed.lyrics) };
}

export function cancelPrefetch(unlessPlaying?: string): void {
  if (!queued || queued.id === unlessPlaying) return;
  queued.controller.abort();
  queued = null;
}

interface ReadyPrefetch {
  videoId: string;
  prefetched: Song;
  confirm: (detail: PlayerDetails) => void;
}

export type LyricPlayback = PlayerDetails | ReadyPrefetch;

export function readyPrefetch(videoId: string): ReadyPrefetch | null {
  if (!queued || queued.id !== videoId || queued.priority !== providerPriority || !queued.ready) return null;
  const metadata = getPrefetchSong(videoId);
  if (!metadata?.durationMs || !metadata.title.trim() || !metadata.artist.trim()) return null;
  const prefetched = { ...metadata, duration: Math.round(metadata.durationMs / 1000) };
  if (queued.videoId !== providerId(prefetched)) return null;
  return { videoId, prefetched, confirm: queued.confirm };
}

const WARM_FONTS_SECONDS = 5;
const PREPARE_VIEW_SECONDS = 2;

export function prefetchLyrics(next: VideoMetadata, remaining: number): void {
  if (queued && (queued.id !== next.id || queued.priority !== providerPriority)) cancelPrefetch();
  if (!queued) {
    if (!next.title.trim() || !next.artist.trim()) return;
    logCore("Prefetching for: ", next.title, next.artist);
    queued = startRequest({ ...next, duration: Math.round(next.durationMs / 1000) }, null);
    const request = queued;
    void request.done.catch(error => {
      if (queued === request) cancelPrefetch();
      logError(error);
    });
  }
  queued.prepareNext(remaining);
}

// One request owns the providers, selection and any pending upgrades. Only playback
// attaches a view and supplies the caption tracks and the deadline for YouTube lyrics.
function startRequest(song: Song, manual: LyricSourceKey | null) {
  const controller = new AbortController();
  const { signal } = controller;
  const videoId = providerId(song);
  const swappedVideoId = videoId !== song.id;
  const priority = providerPriority;
  const sourceMap = newSourceMap();
  const { promise: whenPlaying, resolve: activate } = Promise.withResolvers<void>();
  const providerParameters: ProviderParameters = {
    song: song.title.trim(),
    artist: normalizeArtist(song.artist),
    duration: song.duration,
    videoId,
    audioTrackData: null,
    album: song.album,
    sourceMap,
    alwaysFetchMetadata: swappedVideoId,
    whenPlaying,
    signal,
  };
  let session: Session | null = null;
  let live = false;
  let hasShownLyrics = false;
  let settled = false;
  let songKey = song.id;
  let handoff = false;
  let remaining = Infinity;
  let cancelPreparation: (() => void) | undefined;
  let prepared: ReturnType<typeof prepare> | undefined;
  signal.addEventListener(
    "abort",
    () => {
      cancelPreparation?.();
      session?.selection.dispose();
      activate();
    },
    { once: true }
  );

  function bestResult() {
    return session ? session.selection.best()?.result : sourceMap["yt-lyrics"].lyricSourceResult;
  }

  function prepareNext(seconds = remaining) {
    if (signal.aborted || live) return;
    remaining = seconds;
    if (remaining > PREPARE_VIEW_SECONDS) {
      cancelPreparation?.();
      cancelPreparation = undefined;
    }
    if (!(remaining <= WARM_FONTS_SECONDS)) return;
    const result = bestResult();
    if (result !== prepared?.result) {
      cancelPreparation?.();
      cancelPreparation = undefined;
      prepared = undefined;
      if (!result?.lyrics?.length) return;
      prepared = prepare(song, result);
      void warmLyricFonts(prepared.timed.lyrics, result.language, signal).catch(logCore);
    }
    if (prepared && remaining <= PREPARE_VIEW_SECONDS) {
      cancelPreparation ??= mainView.prepareLyrics(prepared.timed.lyrics, prepared.result.language);
    }
  }

  function show(provider: LyricSourceKey | undefined, result: LyricSourceResult, provisional = false) {
    if (!live || signal.aborted || !result.lyrics?.length) return;
    logCore(
      (AppState.lyricData?.songKey === songKey ? "Upgrading to lyrics from " : "Got Lyrics from ") + result.source
    );
    const ready = prepared?.result === result ? prepared : prepare(song, result);
    prepared = undefined;
    const data: LyricSourceResultWithMeta = {
      song: providerParameters.song,
      artist: providerParameters.artist,
      album: providerParameters.album || "",
      duration: providerParameters.duration,
      videoId,
      providerKey: provider,
      ...result,
      ...ready.timed,
      playbackVideoId: song.id,
      songKey,
    };
    if (!provisional) {
      recordAvailableProviders(sourceMap);
      AppState.lastLoadedVideoId = song.id;
    }
    processLyrics(document, data, { provisional, signal, handoff, prepared: ready.analysis, searchDone: done });
    retainParsedLyrics(data);
    hasShownLyrics = !provisional;
  }

  const showNotFound = () =>
    show(undefined, {
      lyrics: [{ startTimeMs: 0, words: t("lyrics_notFound"), durationMs: 0 }],
      source: "Unknown",
      sourceHref: "",
      musicVideoSynced: false,
      cacheAllowed: false,
    });

  async function fetchSources() {
    providerParameters.album = (await getSongAlbum(videoId, signal)) || song.album;
    if (signal.aborted) return;
    const ytLyricsPromise = getLyrics(providerParameters, "yt-lyrics")
      .then(lyrics => {
        if (live && !signal.aborted && !hasShownLyrics && !AppState.areLyricsLoaded && lyrics) {
          show(undefined, lyrics, true);
        } else if (!session) prepareNext();
        return lyrics;
      })
      .catch(error => {
        logCore(error);
        return null;
      });

    await applyProviderMetadata(providerParameters);
    if (signal.aborted) return;
    const pinnedProvider = await resolvePin(song.id, providerParameters, manual);
    if (signal.aborted) return;
    const orderedProviders = orderByPin(priority, pinnedProvider);

    // A source the listener picked by hand is shown whatever the checks say; they only withhold the rest.
    let savedOverridingPick = false;
    const manuallySelected = (provider: LyricSourceKey): boolean => {
      if (pinnedProvider && keepsPin(pinnedProvider, provider)) {
        // Picking the top source saves no pin, since it normally shows by itself. One that only shows
        // because the pick overrode a check has to be remembered, or it is withheld again next time.
        if (!savedOverridingPick && pinnedProvider === manual) {
          savedOverridingPick = true;
          void saveProviderPin(song.id, {
            key: pinnedProvider,
            unisonLyricsId: AppState.availableUnisonLyricsId,
          });
        }
        return true;
      }
      return false;
    };

    const selection = createSelection<LyricSourceKey, LyricSourceResult>({
      order: orderedProviders,
      isVisible: (provider, result) => {
        const lines = result.lyrics;
        return (
          !hiddenInstrumentals.size ||
          !lines ||
          !isInstrumentalOnly(lines) ||
          !hiddenInstrumentals.has(sourceSync(lines)) ||
          manuallySelected(provider)
        );
      },
      display: (provider, sourceLyrics) => {
        if (live) show(provider, sourceLyrics);
        else prepareNext();
      },
      displayNone: () => {
        // Withheld sources can still be reinstated after the agreement check.
        if (settled) showNotFound();
      },
    });

    const isCheckedAgainstYt = (provider: LyricSourceKey) => !isUnisonKey(provider) && provider !== "yt-lyrics";
    const ytMismatches = new Map<LyricSourceKey, LyricSourceResult>();
    let hasYtMatch = false;

    const evaluate = async (provider: LyricSourceKey): Promise<void> => {
      const sourceLyrics = sourceMap[provider].lyricSourceResult as LyricSourceResult | null;
      if (!sourceLyrics?.lyrics || sourceLyrics.lyrics.length === 0) {
        selection.report(provider, { kind: "rejected" });
        return;
      }
      if (signal.aborted) return;
      selection.report(provider, { kind: "displayable", result: sourceLyrics });

      // Checked against YouTube's own lyrics after showing rather than before, since that lookup is
      // the slowest step. A mismatch is withdrawn, and the next best source takes its place.
      if (!isCheckedAgainstYt(provider)) return;
      const ytLyrics = (await ytLyricsPromise) as YTLyricSourceResult | null;
      if (ytLyrics === null || signal.aborted) return;
      if (lyricsMatch(lyricText(sourceLyrics.lyrics), ytLyrics.text)) {
        hasYtMatch = true;
        return;
      }
      ytMismatches.set(provider, sourceLyrics);
      const withheld = !manuallySelected(provider);
      if (withheld) selection.report(provider, { kind: "rejected" });
      logCore(
        `Got lyrics from ${sourceLyrics.source}, but they don't match YT lyrics. ` +
          (withheld ? "Rejecting." : "Keeping them, as this source was picked manually.")
      );
    };

    // When no source matches YouTube's lyrics, the fault is more likely YouTube's (a truncated or
    // wrong entry) than every source's, provided most of them agree with each other.
    const reinstateAgreeingSources = (): void => {
      if (signal.aborted || hasYtMatch) return;
      const mismatched = orderedProviders.flatMap(key => {
        const result = ytMismatches.get(key);
        return result?.lyrics ? [{ key, source: result.source, text: lyricText(result.lyrics), result }] : [];
      });
      const agreed = new Set(agreeingKeys(mismatched));
      if (agreed.size === 0) return;
      logCore(`No source matched YT lyrics, but most agree with each other. Allowing: ${[...agreed].join(", ")}`);
      for (const { key, result } of mismatched) {
        if (agreed.has(key)) selection.report(key, { kind: "displayable", result });
      }
    };

    const run = async (provider: LyricSourceKey): Promise<void> => {
      try {
        if (provider === "yt-lyrics") await ytLyricsPromise;
        else {
          if (provider === "yt-captions") await whenPlaying;
          await getLyrics(providerParameters, provider);
          if (!live && !sourceMap[provider].filled && !signal.aborted) {
            // A failed stream leaves unanswered sources unfilled. Give playback its usual retry.
            await whenPlaying;
            await getLyrics(providerParameters, provider);
          }
        }
      } catch (err) {
        logCore(err);
      }
      if (signal.aborted) return;
      await evaluate(provider);
    };

    let refreshing: Promise<void> | undefined;
    async function refreshUnison() {
      // The saved pin was decided from the previous Unison answer, so decide it again.
      if (pinnedProvider && (isUnisonKey(pinnedProvider) || unisonRanksAbove(priority, pinnedProvider))) {
        if (live) reloadLyrics();
        else cancelPrefetch();
        return;
      }
      const unisonKeys = orderedProviders.filter(isUnisonKey);
      // A request still finishing would be joined instead of refilled, and report the old lyrics.
      await Promise.allSettled(unisonKeys.map(key => settledLyrics(providerParameters, key)));
      if (signal.aborted) return;
      for (const key of unisonKeys) {
        sourceMap[key].filled = false;
        selection.report(key, { kind: "pending" });
      }
      await Promise.all(unisonKeys.map(run));
    }

    session = {
      videoId,
      signal,
      selection,
      refreshUnison: () => (refreshing = refreshUnison()),
    };

    if (live) activeSession = session;

    // Unison is not checked against YouTube and can answer much later, so the verdict does not wait on it.
    const ytChecked = orderedProviders.filter(isCheckedAgainstYt);
    const ytUnchecked = orderedProviders.filter(provider => !isCheckedAgainstYt(provider));
    await Promise.allSettled([
      Promise.allSettled(ytChecked.map(run)).then(reinstateAgreeingSources),
      ...ytUnchecked.map(run),
    ]);
    await whenPlaying;
    if (signal.aborted) return;

    // Show usable lyrics immediately. Only a negative verdict needs to wait for
    // Unison's personal answer and any parsing it triggered.
    const lines = selection.best()?.result.lyrics;
    if (orderedProviders.some(isUnisonKey) && !lines?.some(line => line.startTimeMs !== 0)) {
      await waitForUnison(videoId, signal);
      await refreshing;
      if (signal.aborted) return;
    }
    settled = true;
    const winner = selection.best();
    if (!winner) showNotFound();
    else if (selection.displayedKey !== winner.key) selection.present();

    if (
      pinnedProvider &&
      !keepsPin(pinnedProvider, selection.displayedKey ?? undefined) &&
      !(swappedVideoId && isUnisonKey(pinnedProvider)) &&
      pinnedVariants(priority, pinnedProvider).every(key => sourceMap[key]?.filled)
    ) {
      void saveProviderPin(song.id, null);
    }

    if (recordAvailableProviders(sourceMap)) {
      refreshDockSources();
    }
    void completeSourceProbe(providerParameters, signal);
  }

  // A queue ID is enough to present lyrics. Captions need the new player's audio track.
  function confirm(detail: PlayerDetails) {
    if (signal.aborted) return;
    providerParameters.audioTrackData = detail.audioTrackData;
    if (!sourceMap.metadata.lyricSourceResult?.duration) providerParameters.duration = Number(detail.duration);
    activate();
  }

  const done = fetchSources();
  return {
    id: song.id,
    videoId,
    priority,
    controller,
    done,
    prepareNext,
    confirm,
    get ready() {
      return !!bestResult()?.lyrics?.length;
    },
    get session() {
      return session;
    },
    get shown() {
      return hasShownLyrics;
    },
    play(current: Song, detail: PlayerDetails | null, rendererKey: string) {
      if (
        current.segmentMap !== song.segmentMap ||
        (song.segmentMap && (current.isVideo !== song.isVideo || current.duration !== song.duration))
      ) {
        prepared = undefined;
      }
      song = current;
      songKey = rendererKey;
      live = true;
      activeSession = session;
      if (detail) confirm(detail);
      handoff = true;
      if (session) session.selection.present();
      else {
        // YouTube can answer before metadata and pins finish setting up the selection.
        const early = sourceMap["yt-lyrics"].lyricSourceResult;
        if (early && !AppState.areLyricsLoaded) show(undefined, early, true);
      }
      handoff = false;
      cancelPreparation?.();
      cancelPreparation = undefined;
    },
  };
}

export async function createLyrics(detail: LyricPlayback, signal: AbortSignal): Promise<void> {
  const { videoId } = detail;
  if (!videoId) {
    logCore(SERVER_ERROR_LOG, "Invalid video id");
    return;
  }

  let shouldCleanupLoader = false;
  try {
    let matchingSong = "prefetched" in detail ? detail.prefetched : await getSongMetadata(videoId, 1, signal);
    if (signal.aborted) return;
    const segmentMap = matchingSong?.segmentMap;
    const current = AppState.lyricData;
    const isSoftReload = current?.videoId === videoId;
    const isCounterpartSwitch =
      !!current && !isSoftReload && matchingSong?.counterpartVideoId === current.videoId && !!segmentMap;
    const newSong = !isSoftReload && !isCounterpartSwitch;

    if (!newSong) {
      if (isCounterpartSwitch && segmentMap) {
        applySegmentMapToLyrics(current, mainView.lines, segmentMap);
        // Another switch can arrive before the refetch finishes. Track the timing now on screen.
        current.videoId = videoId;
      }
      AppState.suppressZeroTime = Date.now() + 5000;
      AppState.areLyricsTicking = true;
      publishSecondaryViews();
      logCore("Keeping current lyrics while fetching a replacement");
    } else {
      clearTranslationCache();
      AppState.areLyricsLoaded = false;
      AppState.areLyricsTicking = false;
      AppState.suppressZeroTime = 0;
      if (!matchingSong) {
        resetPlaybackClock();
        renderLoader();
        shouldCleanupLoader = true;
        matchingSong = await getSongMetadata(videoId, 250, signal);
        if (signal.aborted) return;
      }
    }

    const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1];
    if (tabSelector?.getAttribute("aria-selected") !== "true" && !isLyricsWantedOffTab()) {
      AppState.areLyricsLoaded = false;
      AppState.areLyricsTicking = false;
      AppState.lyricInjectionFailed = true;
      if (newSong && !shouldCleanupLoader) cleanup();
      logCore(LYRICS_TAB_HIDDEN_LOG);
      return;
    }

    const song: Song =
      "prefetched" in detail
        ? detail.prefetched
        : {
            id: videoId,
            title: matchingSong?.title || detail.song,
            artist: matchingSong?.artist || detail.artist,
            album: matchingSong?.album || "",
            duration: Number(detail.duration),
            isVideo: detail.contentRect.width !== 0 && detail.contentRect.height !== 0,
            counterpartVideoId: matchingSong?.counterpartVideoId,
            segmentMap: matchingSong?.segmentMap,
          };
    if (!song.title.trim() || !song.artist.trim()) {
      logCore(SERVER_ERROR_LOG, "Empty song or artist name");
      return;
    }

    logCore(FETCH_LYRICS_LOG, song.title, song.artist);
    if (
      queued &&
      (queued.id !== videoId ||
        queued.videoId !== providerId(song) ||
        queued.priority !== providerPriority ||
        AppState.manualProviderKey)
    ) {
      cancelPrefetch();
    }
    const request = queued ?? startRequest(song, AppState.manualProviderKey);
    queued = null;
    signal.addEventListener("abort", () => request.controller.abort(), { once: true });
    request.play(song, "prefetched" in detail ? null : detail, current && !newSong ? current.songKey : videoId);
    if (newSong && !shouldCleanupLoader) {
      if (AppState.areLyricsLoaded) hideLoader();
      else {
        resetPlaybackClock();
        renderLoader();
        shouldCleanupLoader = true;
      }
    }
    await request.done;
    if (request.shown) shouldCleanupLoader = false;
  } finally {
    if (shouldCleanupLoader && !signal.aborted) flushLoader();
  }
}
