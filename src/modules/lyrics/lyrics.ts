/**
 * @fileoverview Main lyrics handling module for
 * Manages lyrics fetching, caching, processing, and rendering.
 */

import {
  FETCH_LYRICS_LOG,
  LYRICS_TAB_HIDDEN_LOG,
  PROVIDER_CONFIGS,
  SEEK_EVENT,
  SERVER_ERROR_LOG,
  TAB_HEADER_CLASS,
} from "@constants";
import { AppState, type PlayerDetails, reloadLyrics } from "@core/appState";
import { t } from "@core/i18n";
import { type LineData, type LyricsData, processLyrics } from "@modules/lyrics/injectLyrics";
import {
  flushLoader,
  refreshDockSources,
  refreshShownUnisonData,
  renderLoader,
  setExplorationNotice,
} from "@modules/ui/dom";
import { isLyricsWantedOffTab, publishSecondaryViews } from "@modules/ui/secondaryViews";
import type { Lyric, LyricSourceResult, ProviderParameters, SourceMapType } from "./providers/shared";
import {
  isUnisonKey,
  keepsPin,
  loadProviderPin,
  orderByPin,
  pinnedVariants,
  type ProviderPin,
  pinWithVote,
  richestLevel,
  saveProviderPin,
  type UnisonLyric,
  unisonOverride,
  unisonRanksAbove,
} from "@modules/lyrics/providerPin";
import { getLyrics, type LyricSourceKey, newSourceMap, providerPriority, settledLyrics } from "./providers/shared";
import {
  isUnisonChallengerPending,
  onUnisonChallenger,
  setUnisonListeners,
  unisonChallenger,
} from "@modules/lyrics/providers/unison";
import { createSelection, type Verdict } from "@modules/lyrics/selection";
import { createRankedSession } from "@modules/lyrics/rankedSession";
import { ensureFreshRanking, keysByPrior, loadRanking, readRankedSelectionFlag } from "@modules/lyrics/ranking";
import { planExploration } from "@modules/lyrics/exploration";
import { fingerprintLyrics } from "@modules/lyrics/fingerprint";
import { agreeingKeys, lyricsMatch } from "@modules/lyrics/sourceAgreement";
import { awaitUnifiedStream } from "./providers/unified";
import type { YTLyricSourceResult } from "./providers/yt";
import { getSongAlbum, getSongMetadata, type SegmentMap } from "./requestSniffer/requestSniffer";
import { getSegmentMapTimeShiftMs, retimeToSegmentMap } from "@modules/lyrics/segmentMap";
import { clearCache as clearTranslationCache } from "./translation";
import { mainView } from "@modules/ui/mainLyricsView";
import { resetPlaybackClock, resumeAllAutoscroll } from "@modules/ui/lyricsRenderer";
import { registerThemeSetting } from "@braccato/core/themeSettings";
import { logCore } from "@core/logger";

const hideInstrumentalOnly = registerThemeSetting("blyrics-hide-instrumental-only", false, true);

/** The song whose lyrics are being chosen or shown; late Unison answers are fed back into it. */
let activeSession: {
  videoId: string;
  signal: AbortSignal;
  dispose: () => void;
  refreshUnison: () => Promise<void>;
} | null = null;

setUnisonListeners({
  onLyricsChanged: videoId => {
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
          part.lyricElement.dataset.time = String(part.time);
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

interface ResolvedPin {
  key: LyricSourceKey | null;
  /** The saved pin, or null for a pick made by hand this play (which is never replaced). */
  saved: ProviderPin | null;
}

async function resolvePin(videoId: string, providerParameters: ProviderParameters): Promise<ResolvedPin> {
  const manual = AppState.manualProviderKey;
  const stored = manual ? null : await loadProviderPin(videoId);
  const pinned = manual ?? stored?.key ?? null;
  if (!pinned) return { key: null, saved: null };
  if (!isUnisonKey(pinned) && !(stored && unisonRanksAbove(providerPriority, stored.key))) {
    return { key: pinned, saved: stored };
  }

  const unisonKey = providerPriority.find(isUnisonKey);
  if (!unisonKey) return { key: pinned, saved: stored };
  try {
    await getLyrics(providerParameters, unisonKey);
  } catch (err) {
    logCore(err);
    return { key: pinned, saved: stored };
  }

  const unison = unisonLyricIn(providerParameters.sourceMap);
  const override = stored && unisonOverride(providerPriority, stored, unison);
  if (override && unison) {
    const replaced: ProviderPin = { key: override, unisonLyricsId: unison.lyricsId, richest: stored.richest };
    void saveProviderPin(videoId, replaced);
    return { key: pinWithVote(override, unison.vote), saved: replaced };
  }
  return { key: pinWithVote(pinned, unison?.vote), saved: stored };
}

/** The richest sync level the listener can pick from now, for a pin saved now. */
function richestAvailable(key: LyricSourceKey): number {
  return richestLevel([...AppState.availableProviderKeys, key]);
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

/**
 * Main function to create and inject lyrics for the current song.
 * Handles caching, API requests, and fallback mechanisms.
 *
 * @param detail - Song and player details
 * @param signal - signal to cancel injection
 */
export async function createLyrics(detail: PlayerDetails, signal: AbortSignal): Promise<void> {
  let song = detail.song;
  let artist = detail.artist;
  let videoId = detail.videoId;
  let duration = Number(detail.duration);
  const audioTrackData = detail.audioTrackData;
  const isMusicVideo = detail.contentRect.width !== 0 && detail.contentRect.height !== 0;

  if (!videoId) {
    logCore(SERVER_ERROR_LOG, "Invalid video id");
    return;
  }

  // An exploration notice belongs to the play that showed the challenger.
  setExplorationNotice(null);
  let shouldCleanupLoader = false;

  try {
    // We should get recalled if we were executed without a valid song/artist and aren't able to get lyrics

    let matchingSong = await getSongMetadata(videoId, 1, signal);
    let swappedVideoId = false;
    let isAVSwitch =
      (matchingSong &&
        matchingSong.counterpartVideoId &&
        matchingSong.counterpartVideoId === AppState.lastLoadedVideoId) ||
      AppState.lastLoadedVideoId === videoId;

    let segmentMap = matchingSong?.segmentMap || null;

    const isSoftReload = AppState.lastLoadedVideoId === videoId && AppState.lyricData != null;

    // On a switch to the song's other version, the lines on screen are swapped for the refetched ones
    // rather than torn down first. Clearing them collapses the panel, and the browser clamps its scroll
    // to the top until the next tick brings it back. Only then, though: a same-song reload counts as an
    // A/V switch above too, and one that turned translations or romanization off has to rebuild, as a
    // swap keeps the lines that still carry them.
    const isCounterpartSwitch =
      !!matchingSong?.counterpartVideoId && matchingSong.counterpartVideoId === AppState.lastLoadedVideoId;
    let keepsLinesOnScreen = false;
    if (isAVSwitch && segmentMap) {
      keepsLinesOnScreen = isCounterpartSwitch;
      applySegmentMapToLyrics(AppState.lyricData, mainView.lines, segmentMap);
      AppState.suppressZeroTime = Date.now() + 5000;
      AppState.areLyricsTicking = true; // Keep lyrics ticking while new lyrics are fetched.
      // The window keeps showing these lines through the refetch, so it needs the same deadline.
      publishSecondaryViews();
      logCore("Switching between audio/video: Skipping Loader", segmentMap);
    } else if (isSoftReload) {
      // Same-song reload (provider switch or translation/romanization toggle): keep the
      // current lyrics on screen and swap them in once the new ones are ready, no loader.
      AppState.suppressZeroTime = Date.now() + 5000;
      AppState.areLyricsTicking = true;
      publishSecondaryViews();
      logCore("Soft reload: keeping current lyrics, skipping loader");
    } else {
      logCore("Not Switching between audio/video", isAVSwitch, segmentMap);
      renderLoader();
      shouldCleanupLoader = true;
      clearTranslationCache();
      matchingSong = await getSongMetadata(videoId, 250, signal);
      segmentMap = matchingSong?.segmentMap || null;
      AppState.areLyricsLoaded = false;
      AppState.areLyricsTicking = false;
      AppState.suppressZeroTime = 0;
      resetPlaybackClock();
    }

    if (matchingSong) {
      song = matchingSong.title;
      artist = matchingSong.artist || artist;

      if (isMusicVideo && matchingSong.counterpartVideoId && matchingSong.segmentMap) {
        logCore("Switching VideoId to Audio Id");
        swappedVideoId = true;
        videoId = matchingSong.counterpartVideoId;
      }
    }

    const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1];
    if (tabSelector?.getAttribute("aria-selected") !== "true" && !isLyricsWantedOffTab()) {
      AppState.areLyricsLoaded = false;
      AppState.areLyricsTicking = false;
      AppState.lyricInjectionFailed = true;
      logCore(LYRICS_TAB_HIDDEN_LOG);
      return;
    }

    song = song.trim();
    artist = normalizeArtist(artist);
    let album = await getSongAlbum(videoId, signal);
    if (!album) {
      album = "";
    }

    // Check for empty strings after trimming
    if (!song || !artist) {
      logCore(SERVER_ERROR_LOG, "Empty song or artist name");
      return;
    }

    // Read once, before anything is fetched, so the whole play runs live or in shadow mode.
    const live = await readRankedSelectionFlag();
    if (signal.aborted) {
      return;
    }

    logCore(FETCH_LYRICS_LOG, song, artist);

    let sourceMap = newSourceMap();

    // We depend on the cubey lyrics to fetch certain metadata, so we always call it even if it isn't the top priority
    let providerParameters: ProviderParameters = {
      song,
      artist,
      duration,
      videoId,
      audioTrackData,
      album,
      sourceMap,
      alwaysFetchMetadata: swappedVideoId,
      signal,
      rankedSelection: live,
    };
    // Known before anything loads: whether this play may explore, and the ranking to start from.
    const explorationPlanPromise = planExploration(videoId, false, !live);
    const rankingPromise = loadRanking(videoId);
    let ytLyricsEarlyInjectAbortController = new AbortController();

    let ytLyricsPromise = getLyrics(providerParameters, "yt-lyrics")
      .then(lyrics => {
        if (!AppState.areLyricsLoaded && lyrics && !signal.aborted) {
          if (!ytLyricsEarlyInjectAbortController.signal.aborted) {
            logCore("Temporarily Using YT Music Lyrics while we wait for synced lyrics to load");
            let lyricsWithMeta = {
              ...lyrics,
              song: providerParameters.song,
              artist: providerParameters.artist,
              duration: providerParameters.duration,
              videoId: providerParameters.videoId,
              album: providerParameters.album || "",
            };

            processLyrics(document, lyricsWithMeta, true, signal);
            retainParsedLyrics(lyricsWithMeta);
          }
        }
        return lyrics;
      })
      .catch(err => {
        logCore(err);
        return null;
      });

    try {
      let meta = await getLyrics(providerParameters, "metadata");
      if (meta && meta.album && meta.album.length > 0) {
        providerParameters.album = meta.album;
      }
      if (meta && meta.song && meta.song.length > 0 && song !== meta.song) {
        logCore("Using '" + meta.song + "' for song instead of '" + song + "'");
        providerParameters.song = meta.song;
      }

      if (meta && meta.artist && meta.artist.length > 0 && artist !== meta.artist) {
        logCore("Using '" + meta.artist + "' for artist instead of '" + artist + "'");
        providerParameters.artist = meta.artist;
      }

      if (meta && meta.duration && duration !== meta.duration) {
        logCore("Using '" + meta.duration + "' for duration instead of '" + duration + "'");
        providerParameters.duration = meta.duration;
      }
    } catch (err) {
      logCore(err);
    }

    const resolvedPin = await resolvePin(detail.videoId, providerParameters);
    const pinnedProvider = resolvedPin.key;
    const orderedProviders = orderByPin(providerPriority, pinnedProvider);
    const rankingVideoId = providerParameters.videoId;
    const [, explorationPlan] = await Promise.all([rankingPromise, explorationPlanPromise]);
    explorationPlan.pinned = pinnedProvider !== null;
    if (signal.aborted) return;

    const show = (
      provider: LyricSourceKey | undefined,
      sourceLyrics: LyricSourceResult,
      replacing: boolean,
      challenger = false
    ) => {
      if (signal.aborted || !sourceLyrics.lyrics) return;
      // The timing already matches this view, so no segment map is needed.
      const songSegmentMap = isMusicVideo === (sourceLyrics.musicVideoSynced === true) ? null : segmentMap;
      logCore((replacing ? "Upgrading to lyrics from " : "Got Lyrics from ") + sourceLyrics.source);

      // Preserve song and artist information in the lyrics data for the "Add Lyrics" button
      const lyricsWithMeta: LyricSourceResultWithMeta = {
        song: providerParameters.song,
        artist: providerParameters.artist,
        album: providerParameters.album || "",
        duration: providerParameters.duration,
        videoId: providerParameters.videoId,
        providerKey: provider,
        ...sourceLyrics,
      };

      // Re-timed here, before anything is built, so the silences the other version opens can be
      // filled with instrumental lines, and every view builds from the same lines. Unsynced lines
      // have no timing to move. The outro is filled to the length of what is playing, which is not
      // the provider's duration once the video id was swapped for its audio counterpart.
      if (songSegmentMap !== null && sourceLyrics.lyrics.some(line => line.startTimeMs !== 0)) {
        lyricsWithMeta.lyrics = retimeToSegmentMap(sourceLyrics.lyrics, songSegmentMap, duration * 1000);
        lyricsWithMeta.musicVideoSynced = isMusicVideo;
      }

      recordAvailableProviders(sourceMap);
      AppState.lastLoadedVideoId = detail.videoId;
      setExplorationNotice(challenger ? { onSwitchBack: () => rankedSession.switchBack() } : null);
      processLyrics(document, lyricsWithMeta, false, signal, replacing);
      retainParsedLyrics(lyricsWithMeta);
      shouldCleanupLoader = false;
    };

    const showNotFound = () =>
      show(
        undefined,
        {
          lyrics: [
            {
              startTimeMs: 0,
              words: t("lyrics_notFound"),
              durationMs: 0,
            },
          ],
          source: "Unknown",
          sourceHref: "",
          musicVideoSynced: false,
          cacheAllowed: false,
        },
        false
      );

    let hasShownLyrics = false;
    const displayChosen = (provider: LyricSourceKey, sourceLyrics: LyricSourceResult, challenger = false) => {
      ytLyricsEarlyInjectAbortController.abort("Lyrics are ready");
      show(provider, sourceLyrics, hasShownLyrics || keepsLinesOnScreen, challenger);
      hasShownLyrics = true;
    };

    // The priority list decides what is shown unless ranked selection is live; then it is not built.
    const legacySelection = live
      ? null
      : createSelection<LyricSourceKey, LyricSourceResult>({
          order: orderedProviders,
          display: (provider, sourceLyrics) => displayChosen(provider, sourceLyrics),
          displayNone: showNotFound,
        });

    let youtubeText: string | null | undefined;
    const rankedSessionOptions: Parameters<typeof createRankedSession>[0] = {
      videoId: rankingVideoId,
      keys: orderedProviders,
      pinnedKeys: new Set(pinnedProvider ? pinnedVariants(providerPriority, pinnedProvider) : []),
      pinRichest: pinnedProvider && resolvedPin.saved ? (resolvedPin.saved.richest ?? null) : null,
      plan: explorationPlan,
      live,
      youtubeText: () => youtubeText,
      display: (provider, sourceLyrics, _cause, challenger) => displayChosen(provider, sourceLyrics, challenger),
      displayNone: showNotFound,
      // A Unison challenger is pinned by its own id, not the one Unison serves to everyone.
      adopt: (key, unisonLyricsId) =>
        void saveProviderPin(detail.videoId, {
          key,
          unisonLyricsId: isUnisonKey(key) ? unisonLyricsId : AppState.availableUnisonLyricsId,
          richest: richestAvailable(key),
        }),
      upgradePin: (key, unisonLyricsId, level) =>
        void saveProviderPin(detail.videoId, {
          key,
          unisonLyricsId: isUnisonKey(key) ? unisonLyricsId : AppState.availableUnisonLyricsId,
          richest: Math.max(level, richestAvailable(key)),
        }),
      restorePin: level => {
        const saved = resolvedPin.saved;
        if (saved) void saveProviderPin(detail.videoId, { ...saved, richest: Math.max(level, saved.richest ?? 0) });
      },
      legacyShown: () => legacySelection?.displayedKey ?? null,
    };
    const rankedSession = createRankedSession(rankedSessionOptions);
    const displayedKey = (): LyricSourceKey | null =>
      legacySelection ? legacySelection.displayedKey : rankedSession.displayedKey;

    // Ranked selection checks against YouTube's lyrics through a rank penalty, so it needs their text.
    void ytLyricsPromise.then(ytLyrics => {
      youtubeText = ytLyrics ? (ytLyrics as YTLyricSourceResult).text : null;
      if (!signal.aborted) rankedSession.rescore();
    });

    const reportEverywhere = (provider: LyricSourceKey, verdict: Verdict<LyricSourceResult>) => {
      legacySelection?.report(provider, verdict);
      rankedSession.report(provider, verdict);
    };

    const isCheckedAgainstYt = (provider: LyricSourceKey) => !isUnisonKey(provider) && provider !== "yt-lyrics";
    const ytMismatches = new Map<LyricSourceKey, LyricSourceResult>();
    let hasYtMatch = false;

    // A source the listener picked by hand is shown whatever the checks say; they only withhold the rest.
    // The YouTube check withholds only from the priority list; ranked selection penalises instead.
    let savedOverridingPick = false;
    const withhold = (provider: LyricSourceKey, everywhere: boolean): boolean => {
      if (pinnedProvider && keepsPin(pinnedProvider, provider)) {
        // Picking the top source saves no pin, since it normally shows by itself. One that only shows
        // because the pick overrode a check has to be remembered, or it is withheld again next time.
        if (!savedOverridingPick && pinnedProvider === AppState.manualProviderKey) {
          savedOverridingPick = true;
          void saveProviderPin(detail.videoId, {
            key: pinnedProvider,
            unisonLyricsId: AppState.availableUnisonLyricsId,
            richest: richestAvailable(pinnedProvider),
          });
        }
        return false;
      }
      if (everywhere) reportEverywhere(provider, { kind: "rejected" });
      else legacySelection?.report(provider, { kind: "rejected" });
      return true;
    };

    const evaluate = async (provider: LyricSourceKey): Promise<void> => {
      const sourceLyrics = sourceMap[provider].lyricSourceResult as LyricSourceResult | null;
      if (!sourceLyrics?.lyrics || sourceLyrics.lyrics.length === 0) {
        reportEverywhere(provider, { kind: "rejected" });
        return;
      }
      if (
        hideInstrumentalOnly.getBooleanValue() &&
        isInstrumentalOnly(sourceLyrics.lyrics) &&
        withhold(provider, true)
      ) {
        return;
      }
      if (signal.aborted) return;
      reportEverywhere(provider, { kind: "displayable", result: sourceLyrics });

      // Checked against YouTube's own lyrics after showing rather than before, since that lookup is
      // the slowest step. A mismatch is withdrawn, and the next best source takes its place.
      if (!legacySelection || !isCheckedAgainstYt(provider)) return;
      const ytLyrics = (await ytLyricsPromise) as YTLyricSourceResult | null;
      if (ytLyrics === null || signal.aborted) return;
      if (lyricsMatch(lyricText(sourceLyrics.lyrics), ytLyrics.text)) {
        hasYtMatch = true;
        return;
      }
      ytMismatches.set(provider, sourceLyrics);
      const withheld = withhold(provider, false);
      logCore(
        `Got lyrics from ${sourceLyrics.source}, but they don't match YT lyrics. ` +
          (withheld ? "Rejecting." : "Keeping them, as this source was picked manually.")
      );
    };

    // When no source matches YouTube's lyrics, the fault is more likely YouTube's (a truncated or
    // wrong entry) than every source's, provided most of them agree with each other.
    const reinstateAgreeingSources = (): void => {
      if (signal.aborted || hasYtMatch || !legacySelection) return;
      const mismatched = orderedProviders.flatMap(key => {
        const result = ytMismatches.get(key);
        return result?.lyrics ? [{ key, source: result.source, text: lyricText(result.lyrics), result }] : [];
      });
      const agreed = new Set(agreeingKeys(mismatched));
      if (agreed.size === 0) return;
      logCore(`No source matched YT lyrics, but most agree with each other. Allowing: ${[...agreed].join(", ")}`);
      for (const { key, result } of mismatched) {
        if (agreed.has(key)) legacySelection.report(key, { kind: "displayable", result });
      }
    };

    // Unison's cold challenger for client-side exploration rides its personal answer, and is offered
    // the moment that arrives. Until then the session treats it as a candidate that has not answered.
    let challengerOffers = 0;
    const offerUnisonChallenger = async (): Promise<void> => {
      if (isUnisonChallengerPending(rankingVideoId)) return;
      const offer = ++challengerOffers;
      try {
        const challenger = unisonChallenger(rankingVideoId, providerParameters.duration * 1000);
        if (challenger?.result.lyrics) {
          const syncType = PROVIDER_CONFIGS.find(config => config.key === challenger.key)?.syncType ?? "unsynced";
          challenger.result.fingerprint = await fingerprintLyrics(syncType, challenger.result.lyrics);
        }
        if (!signal.aborted && offer === challengerOffers) rankedSession.offerChallenger(challenger);
      } catch (err) {
        logCore("Could not read Unison's challenger", err);
        if (!signal.aborted && offer === challengerOffers) rankedSession.offerChallenger(null);
      }
    };
    const stopChallengerOffers = onUnisonChallenger(changed => {
      if (changed === rankingVideoId && !signal.aborted) void offerUnisonChallenger();
    });
    void offerUnisonChallenger();

    const run = async (provider: LyricSourceKey): Promise<void> => {
      try {
        await getLyrics(providerParameters, provider);
      } catch (err) {
        logCore(err);
      }
      if (signal.aborted) return;
      await evaluate(provider);
    };

    activeSession?.dispose();
    activeSession = {
      videoId,
      signal,
      dispose: () => {
        stopChallengerOffers();
        legacySelection?.dispose();
        rankedSession.dispose();
      },
      refreshUnison: async () => {
        // The saved pin was decided from the previous Unison answer, so decide it again.
        if (pinnedProvider && (isUnisonKey(pinnedProvider) || unisonRanksAbove(providerPriority, pinnedProvider))) {
          reloadLyrics();
          return;
        }
        const unisonKeys = orderedProviders.filter(isUnisonKey);
        // A request still finishing would be joined instead of refilled, and report the old lyrics.
        await Promise.allSettled(unisonKeys.map(key => settledLyrics(providerParameters, key)));
        if (signal.aborted) return;
        for (const key of unisonKeys) {
          sourceMap[key].filled = false;
          reportEverywhere(key, { kind: "pending" });
        }
        await Promise.all(unisonKeys.map(run));
      },
    };

    // Unison is not checked against YouTube and can answer much later, so the verdict does not wait on it.
    const ytChecked = orderedProviders.filter(isCheckedAgainstYt);
    const ytUnchecked = orderedProviders.filter(provider => !isCheckedAgainstYt(provider));
    await Promise.allSettled([
      Promise.allSettled(ytChecked.map(run)).then(reinstateAgreeingSources),
      ...ytUnchecked.map(run),
    ]);
    if (signal.aborted) return;
    await offerUnisonChallenger();
    if (signal.aborted) return;
    void awaitUnifiedStream(rankingVideoId).then(offerUnisonChallenger);
    ensureFreshRanking(rankingVideoId);

    if (
      pinnedProvider &&
      !rankedSession.upgradedPin &&
      !keepsPin(pinnedProvider, displayedKey() ?? undefined) &&
      !(swappedVideoId && isUnisonKey(pinnedProvider)) &&
      pinnedVariants(providerPriority, pinnedProvider).every(key => sourceMap[key]?.filled)
    ) {
      void saveProviderPin(detail.videoId, null);
    }

    if (!hasShownLyrics) {
      ytLyricsEarlyInjectAbortController.abort("No lyrics found");
      showNotFound();
    } else if (recordAvailableProviders(sourceMap)) {
      refreshDockSources();
    }
    rankedSession.logSummary();
    void completeSourceProbe(providerParameters, signal);
  } finally {
    if (shouldCleanupLoader) {
      flushLoader();
    }
  }
}

/**
 * Warms caches so lyric fetching is faster
 *
 * @param detail - Song and player details
 * @param isMusicVideo
 */
export async function preFetchLyrics(
  detail: Pick<PlayerDetails, "song" | "artist" | "videoId" | "duration">,
  isMusicVideo: boolean
): Promise<void> {
  logCore("Prefetching next song", detail, isMusicVideo);
  let song = detail.song;
  let artist = detail.artist;
  let videoId = detail.videoId;
  let duration = Number(detail.duration);
  let signal = new AbortController().signal; // create a signal to pass to other funcs, not used

  let matchingSong = await getSongMetadata(videoId, 250, signal);
  let swappedVideoId = false;

  if (matchingSong) {
    song = matchingSong.title;
    artist = matchingSong.artist || artist;

    if (isMusicVideo && matchingSong.counterpartVideoId && matchingSong.segmentMap) {
      swappedVideoId = true;
      videoId = matchingSong.counterpartVideoId;
    }
  }

  song = song.trim();
  artist = normalizeArtist(artist);
  let album = await getSongAlbum(videoId, signal);
  if (!album) {
    album = "";
  }

  logCore("Prefetching for: ", song, artist);

  let sourceMap = newSourceMap();
  const rankedSelection = await readRankedSelectionFlag();
  // We depend on the cubey lyrics to fetch certain metadata, so we always call it even if it isn't the top priority
  let providerParameters: ProviderParameters = {
    song,
    artist,
    duration,
    videoId,
    audioTrackData: null,
    album,
    sourceMap,
    alwaysFetchMetadata: swappedVideoId,
    signal,
    rankedSelection,
  };

  try {
    let meta = await getLyrics(providerParameters, "metadata");
    if (meta && meta.album && meta.album.length > 0 && album !== meta.album) {
      providerParameters.album = meta.album;
    }
    if (meta && meta.song && meta.song.length > 0 && song !== meta.song) {
      providerParameters.song = meta.song;
    }

    if (meta && meta.artist && meta.artist.length > 0 && artist !== meta.artist) {
      providerParameters.artist = meta.artist;
    }

    if (meta && meta.duration && duration !== meta.duration) {
      providerParameters.duration = meta.duration;
    }
  } catch (err) {
    logCore(err);
  }

  const prefetchOrder = rankedSelection ? keysByPrior(await loadRanking(videoId), providerPriority) : providerPriority;
  for (let provider of prefetchOrder) {
    if (signal.aborted) {
      return;
    }

    try {
      let sourceLyrics = await getLyrics(providerParameters, provider);

      if (sourceLyrics && sourceLyrics.lyrics && sourceLyrics.lyrics.length > 0) {
        break;
      }
    } catch (err) {
      logCore(err);
    }
  }
}
