import {
  LYRICS_FOUND_LOG,
  LYRICS_TAB_NOT_DISABLED_LOG,
  NO_LYRICS_FOUND_LOG,
  NO_LYRICS_TEXT_SELECTOR,
  ROMANIZATION_LANGUAGES,
  SYNC_DISABLED_LOG,
  TAB_HEADER_CLASS,
  TRANSLATION_ENABLED_LOG,
} from "@constants";
import { AppState } from "@core/appState";
import { t } from "@core/i18n";
import type { LyricSourceResultWithMeta } from "@modules/lyrics/lyrics";
import type { Lyric, LyricContributor, LyricPart } from "@modules/lyrics/providers/shared";
import { createScriptClassifier, type ScriptClassifier } from "@modules/lyrics/nonLatinScript";
import {
  getRomanizationFromCache,
  getTranslationFromCache,
  romanizeBatch,
  translateBatch,
} from "@modules/lyrics/translation";
import {
  addFooter,
  addNoLyricsButton,
  cleanup,
  createLyricsWrapper,
  flushLoader,
  isLoaderActive,
  isAdPlaying,
  renderLoader,
  setFullscreenNoLyricsState,
} from "@modules/ui/dom";
import { mainView, tickMainView } from "@modules/ui/mainLyricsView";
import { disableNativeLyricsFocus } from "@modules/ui/nativeLyricsFocus";
import { publishSecondaryViews } from "@modules/ui/secondaryViews";
import type { LineData } from "@braccato/core";
import { ytmHost } from "@modules/ui/lyricsHost";
import { injectRomanization, injectTranslation, resetPlaybackClock } from "@modules/ui/lyricsRenderer";
import { findBestLanguageMatch, langCodesMatch, languageMatchesAny } from "@utils";
import { logCore } from "@core/logger";

export type { LineData };

/**
 * What the translation and romanization passes put on one line. They inject straight into the main
 * view's elements and write nothing back to the `Lyric` objects, so a second view building from the
 * same lines would otherwise show neither.
 */
interface LyricLineDecoration {
  romanization?: string;
  timedRomanization?: LyricPart[];
  translation?: string;
  translationLanguage?: string;
}

/**
 * Keyed by the line's index in the lyrics array, which is the only handle a view that built its own
 * elements has on the line these belong to.
 */
export type LyricDecorations = Record<number, LyricLineDecoration>;

function recordLyricDecoration(index: number, decoration: LyricLineDecoration): void {
  AppState.lyricDecorations[index] = { ...AppState.lyricDecorations[index], ...decoration };
}

function updateLyricLanguage(language: string): void {
  if (AppState.lyricData) AppState.lyricData.language = language;
  mainView.setLanguage(language);
  publishSecondaryViews();
}

function isRomanizationDisabledForLang(lang: string): boolean {
  return languageMatchesAny(lang, AppState.romanizationDisabledLanguages);
}

function isTranslationDisabledForLang(lang: string): boolean {
  return languageMatchesAny(lang, AppState.translationDisabledLanguages);
}

export function prepareLyrics(lyrics: readonly Lyric[]) {
  const scripts = createScriptClassifier(lyrics.map(item => item.words));
  return {
    scripts,
    hasNonLatin: lyrics.some(item => !!item.words && scripts.hasNonLatinScript(item.words)),
    allZero: lyrics.every(item => item.startTimeMs === 0),
  };
}

export type SyncType = "richsync" | "synced" | "none";

/**
 * What the current song's lyrics are, independent of any view that renders them. The render
 * records, their container and its measured size belong to the animation engine instance that
 * built them.
 */
export interface LyricsData {
  videoId: string;
  songKey: string;
  revision: number;
  syncType: SyncType;
  isMusicVideoSynced: boolean;
  tabSelector: HTMLElement;
  hasNonLatin: boolean;
  language?: string | null;
  songwriters?: readonly string[];
  contributors?: readonly LyricContributor[];
  song: string;
  artist: string;
  /** YouTube's own lines, shown while the synced providers are still being asked. */
  isProvisional: boolean;
}

interface InjectionOptions {
  provisional: boolean;
  signal: AbortSignal;
  handoff: boolean;
  searchDone: Promise<void>;
  prepared: ReturnType<typeof prepareLyrics>;
}

export function processLyrics(doc: Document, data: LyricSourceResultWithMeta, options: InjectionOptions): void {
  const lyrics = data.lyrics;
  if (!lyrics || lyrics.length === 0) {
    throw new Error(NO_LYRICS_FOUND_LOG);
  }

  logCore(LYRICS_FOUND_LOG);

  const ytMusicLyrics = document.querySelector(NO_LYRICS_TEXT_SELECTOR)?.parentElement;
  if (ytMusicLyrics) {
    ytMusicLyrics.classList.add("blyrics-hidden");
  }

  const replacing =
    !!mainView.container?.isConnected && (options.handoff || AppState.lyricData?.songKey === data.songKey);
  if (!replacing && !mainView.clearOnScreenLyrics()) {
    logCore(LYRICS_TAB_NOT_DISABLED_LOG);
  }
  injectLyrics(doc, data, options, replacing);
}

/** Names the lyrics on screen in the logs, so a later swap can say what it replaced. */
let shownLyricsLabel: string | null = null;
let nextRevision = 0;

function lyricsLabel(data: LyricSourceResultWithMeta): string {
  return data.providerKey ? `${data.source} [${data.providerKey}]` : String(data.source);
}

function injectLyrics(
  doc: Document,
  data: LyricSourceResultWithMeta,
  options: InjectionOptions,
  replacing: boolean
): void {
  const { provisional, signal, prepared } = options;
  const keepLoaderVisible = provisional && !options.handoff;
  // Provisional and upgraded lyrics can share one request and reuse the same line elements.
  const revision = ++nextRevision;
  const isStale = () => signal.aborted || AppState.lyricData?.revision !== revision;

  const lyrics = data.lyrics!;
  const { scripts, allZero, hasNonLatin } = prepared;
  const switching = options.handoff && AppState.lyricData?.songKey !== data.songKey;
  if (switching) resetPlaybackClock();
  const slide = switching && replacing && !document.hidden && !isAdPlaying() && ytmHost.isViewVisible();
  cleanup(replacing, slide);
  disableNativeLyricsFocus();

  const lyricsWrapper = createLyricsWrapper(replacing);
  lyricsWrapper.removeAttribute("is-empty");

  if (AppState.isTranslateEnabled) {
    logCore(TRANSLATION_ENABLED_LOG, AppState.translationLanguage);
  }

  const noLyrics = lyrics[0].words === t("lyrics_notFound");
  setFullscreenNoLyricsState(noLyrics);

  const checkSync = allZero && !noLyrics && !options.handoff && isLoaderActive();
  if (keepLoaderVisible || checkSync) renderLoader(true);

  const previousContainer = replacing ? mainView.container : null;
  const previousLines = new Set(replacing ? mainView.lines.map(line => line.lyricElement) : []);
  const previousLabel = shownLyricsLabel;

  mainView.setLyrics(lyrics, {
    mount: lyricsWrapper,
    loaderVisible: keepLoaderVisible,
    noLyrics,
    language: data.language,
    songwriters: data.songwriters,
    // Lyrics for the song on screen swap into its view, so an upgrade keeps the lines that match.
    songKey: data.songKey,
    slide,
  });

  const syncType: SyncType = mainView.syncType;
  const lines: readonly LineData[] = mainView.lines;

  const label = lyricsLabel(data);
  shownLyricsLabel = label;
  if (!replacing) {
    logCore(
      `Set up lyrics from ${label}: ${lines.length} lines, sync ${syncType}${provisional ? " (provisional)" : ""}`
    );
  } else if (previousContainer !== null && mainView.container === previousContainer) {
    const kept = lines.filter(line => previousLines.has(line.lyricElement)).length;
    logCore(`Swapped lyrics from ${previousLabel} to ${label} in place: kept ${kept} of ${lines.length} lines`);
  } else {
    logCore(
      `Replaced lyrics from ${previousLabel} with ${label} by rebuilding the view: ${lines.length} lines, sync ${syncType}`
    );
  }

  const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1] as HTMLElement;

  const lyricsData: LyricsData = {
    videoId: data.playbackVideoId,
    songKey: data.songKey,
    revision,
    syncType: syncType,
    language: data.language,
    isMusicVideoSynced: data.musicVideoSynced === true,
    tabSelector,
    hasNonLatin,
    songwriters: data.songwriters,
    contributors: data.contributors,
    song: data.song,
    artist: data.artist,
    isProvisional: provisional,
  };

  // Set before addFooter so the dock controls read the current song's lyric data.
  AppState.lyricData = lyricsData;

  if (!noLyrics) {
    const unisonData = data.source === "Unison" && "unisonData" in data ? data.unisonData : undefined;
    addFooter(
      data.source,
      data.sourceHref,
      data.song,
      data.artist,
      data.album,
      data.duration,
      data.providerKey,
      data.videoId,
      unisonData,
      syncType === "none",
      data.contributors
    );
  } else {
    addNoLyricsButton(data.song, data.artist, data.album, data.duration, data.videoId);
  }

  void processBatchTranslationsAndRomanizations(doc, data, lines, scripts, isStale, signal);

  AppState.areLyricsTicking = true;
  mainView.relayout();
  tickMainView();
  if (!keepLoaderVisible) {
    const finish = () => {
      requestAnimationFrame(() => {
        if (!isStale()) flushLoader(checkSync);
      });
    };
    // A plain fallback is readable immediately, but a synced provider may still upgrade it.
    if (checkSync) void options.searchDone.then(finish, finish);
    else finish();
  }
  if (allZero) {
    logCore(SYNC_DISABLED_LOG);
  }

  AppState.areLyricsLoaded = true;
}

/**
 * Handles batch translation and romanization processing.
 */
async function processBatchTranslationsAndRomanizations(
  doc: Document,
  data: LyricSourceResultWithMeta,
  linesData: readonly LineData[],
  scripts: ScriptClassifier,
  isStale: () => boolean,
  signal?: AbortSignal
): Promise<void> {
  if (linesData.length === 0) return;

  const lyrics = data.lyrics!;
  const targetTranslationLang = AppState.translationLanguage;
  const isRomanizationEnabled = AppState.isRomanizationEnabled;
  const isTranslateEnabled = AppState.isTranslateEnabled;

  const romanizationBatch: { index: number; text: string }[] = [];
  const translationBatch: { index: number; text: string }[] = [];

  let sourceLanguage = data.language;

  // 1. Identify what needs to be translated/romanized
  lyrics.forEach((item, index) => {
    if (item.isInstrumental) return;

    const lineData = linesData[index];
    const lyricElement = lineData.lyricElement;

    // Authoring tools stamp a default xml:lang on every file, so a language the script contradicts cannot veto.
    const scriptLanguage = scripts.detectScriptLanguage(item.words);
    const trustedLanguage =
      sourceLanguage && scriptLanguage && !langCodesMatch(sourceLanguage, scriptLanguage) ? undefined : sourceLanguage;

    // --- Romanization ---
    const isLanguageDisabledForRomanization = !!trustedLanguage && isRomanizationDisabledForLang(trustedLanguage);
    if (isRomanizationEnabled && !isLanguageDisabledForRomanization) {
      let romanizedResult: string | null = null;
      let timedRomanization: LyricPart[] | null = null;

      if (item.romanization) {
        romanizedResult = item.romanization;
        timedRomanization = item.timedRomanization || null;
      } else {
        romanizedResult = getRomanizationFromCache(item.words);
      }

      if (romanizedResult) {
        if (!isSameText(romanizedResult, item.words)) {
          injectRomanization(doc, lyricElement, lineData, romanizedResult, timedRomanization);
          recordLyricDecoration(index, {
            romanization: romanizedResult,
            timedRomanization: timedRomanization ?? undefined,
          });
        }
      } else {
        const shouldRomanize =
          (sourceLanguage && languageMatchesAny(sourceLanguage, ROMANIZATION_LANGUAGES)) ||
          scripts.hasNonLatinScript(item.words);
        if (shouldRomanize || !sourceLanguage) {
          const detectedLang = scripts.detectScriptLanguage(item.words);
          if (!detectedLang || !isRomanizationDisabledForLang(detectedLang)) {
            romanizationBatch.push({ index, text: item.words });
          }
        }
      }
    }

    // --- Translation ---
    const isSourceLangDisabled = !!trustedLanguage && isTranslationDisabledForLang(trustedLanguage);

    if (isTranslateEnabled && !isSourceLangDisabled) {
      let translationResult: string | null = null;
      let translationLanguage = targetTranslationLang;

      const matchedLang =
        item.translations && findBestLanguageMatch(targetTranslationLang, Object.keys(item.translations));
      if (item.translations && matchedLang) {
        translationResult = item.translations[matchedLang];
        translationLanguage = matchedLang;
      } else if (item.translation && findBestLanguageMatch(targetTranslationLang, [item.translation.lang])) {
        translationResult = item.translation.text;
        translationLanguage = item.translation.lang;
      } else {
        const cached = getTranslationFromCache(item.words, targetTranslationLang);
        if (cached && !isTranslationDisabledForLang(cached.originalLanguage)) {
          translationResult = cached.translatedText;
        }
      }

      if (translationResult && !isSameText(translationResult, item.words)) {
        injectTranslation(doc, lyricElement, translationResult, translationLanguage);
        recordLyricDecoration(index, { translation: translationResult, translationLanguage });
      } else if (sourceLanguage !== targetTranslationLang || scripts.hasNonLatinScript(item.words) || !sourceLanguage) {
        translationBatch.push({ index, text: item.words });
      }
    }
  });

  if (isStale()) return;

  // 2. Perform Batch Requests
  const promises: Promise<void>[] = [];

  if (romanizationBatch.length > 0) {
    promises.push(
      (async () => {
        const response = await romanizeBatch({
          scripts,
          lines: romanizationBatch.map(b => b.text),
          targetLanguage: targetTranslationLang,
          sourceLanguage: sourceLanguage || undefined,
          videoId: data.videoId,
          signal,
        });
        if (isStale()) return;

        if (!sourceLanguage && response.detectedLanguage) {
          sourceLanguage = response.detectedLanguage;
          updateLyricLanguage(sourceLanguage);
          logCore("Determined language via romanization batch: " + sourceLanguage);
        }

        if (isRomanizationDisabledForLang(sourceLanguage || "")) return;

        response.results.forEach((result, i) => {
          if (result) {
            const originalIndex = romanizationBatch[i].index;
            injectRomanization(doc, linesData[originalIndex].lyricElement, linesData[originalIndex], result);
            recordLyricDecoration(originalIndex, { romanization: result });
          }
        });
        publishSecondaryViews();
      })()
    );
  }

  if (translationBatch.length > 0) {
    promises.push(
      (async () => {
        const response = await translateBatch({
          scripts,
          lines: translationBatch.map(b => b.text),
          targetLanguage: targetTranslationLang,
          sourceLanguage: sourceLanguage || undefined,
          videoId: data.videoId,
          signal,
        });
        if (isStale()) return;

        if (!sourceLanguage && response.detectedLanguage) {
          sourceLanguage = response.detectedLanguage;
          updateLyricLanguage(sourceLanguage);
          logCore("Determined language via translation batch: " + sourceLanguage);
        }

        response.results.forEach((result, i) => {
          if (result && !isTranslationDisabledForLang(result.originalLanguage)) {
            const originalIndex = translationBatch[i].index;
            injectTranslation(doc, linesData[originalIndex].lyricElement, result.translatedText, targetTranslationLang);
            recordLyricDecoration(originalIndex, {
              translation: result.translatedText,
              translationLanguage: targetTranslationLang,
            });
          }
        });
        publishSecondaryViews();
      })()
    );
  }

  await Promise.all(promises);
}

/**
 * Compares strings without care for punctuation or capitalization
 * @param str1
 * @param str2
 */
function isSameText(str1: string, str2: string): boolean {
  str1 = str1
    .toLowerCase()
    .replaceAll(/(\p{P})/gu, "")
    .trim();
  str2 = str2
    .toLowerCase()
    .replaceAll(/(\p{P})/gu, "")
    .trim();

  return str1 === str2;
}
