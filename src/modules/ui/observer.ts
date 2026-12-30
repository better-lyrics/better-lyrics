import { playbackSnapshot } from "@modules/ui/playerControls/playhead";
import {
  AUTO_SWITCH_ENABLED_LOG,
  FULLSCREEN_BUTTON_SELECTOR,
  LYRICS_HOST_RECHECK_MS,
  LYRICS_TAB_CLICKED_LOG,
  LYRICS_WRAPPER_ID,
  PREFETCH_METADATA_WAIT_MS,
  SONG_SWITCHED_LOG,
  TAB_HEADER_CLASS,
  TAB_RENDERER_SELECTOR,
} from "@constants";
import { AppState, handleModifications, type PlayerDetails, reloadLyrics } from "@core/appState";
import { syncKaraoke, tickKaraoke } from "@modules/karaoke/karaokeView";
import { isKaraokeActive } from "@modules/karaoke/state";
import { refreshThemeFullscreen } from "@modules/ui/lyricsRenderer";
import { setArtworkTrack } from "@modules/ui/animatedArtwork";
import { setThemeArtwork } from "@modules/ui/mediaColors";
import { cancelPrefetch, prefetchLyrics, readyPrefetch, refreshInstrumentalFilter } from "@modules/lyrics/lyrics";
import {
  getArtworkMetadata,
  getPrefetchSong,
  getQueueVideoId,
  getSongAlbum,
  type VideoMetadata,
} from "@modules/lyrics/requestSniffer/requestSniffer";
import { onAutoSwitchEnabled, onFullScreenDisabled, wakeDockIdle } from "@modules/settings/settings";
import { adjustLyricOffset, OFFSET_STEP, OFFSET_STEP_LARGE } from "@modules/ui/lyricsDock/offset";
import { updateDockFrost } from "@modules/ui/lyricsDock/frost";
import { currentPlayback, mainView, tickMainView } from "@modules/ui/mainLyricsView";
import { preloadArtwork } from "@modules/ui/pictureInPicture/lyricsView";
import { revealQueueAutoplaySection } from "@modules/ui/queueAutoplay";
import {
  closePlayerPageIfOpenedForFullscreen,
  isNavigating,
  isPlayerPageOpen,
  openPlayerPageForFullscreen,
} from "@modules/ui/navigation";
import { isSongChangeReset } from "@modules/ui/lyricsHostState";
import { getResumeScrollElement } from "@modules/ui/resumeScrollButton";
import { isLyricsWantedOffTab } from "@modules/ui/secondaryViews";
import { logCore, logError } from "@core/logger";
import {
  addThumbnail,
  injectSongAttributes,
  isAdPlaying,
  preloadHighResThumbnail,
  resetThumbnailState,
  showYtThumbnail,
  updateFullscreenControlsSnapshot,
} from "./dom";

let wakeLock: WakeLockSentinel | null = null;

// -- Observer Storage & Init Guards --------------------------
let fullscreenObserver: MutationObserver | null = null;
let lyricsTabObserver: MutationObserver | null = null;
let inertObserver: MutationObserver | null = null;
let fullscreenExitObserver: MutationObserver | null = null;
let videoModeObserver: MutationObserver | null = null;

let hasInitializedLyricReloader = false;
let hasInitializedHomepageFullscreen = false;
let hasInitializedAltHover = false;
let hasInitializedLyrics = false;
let metadataAbortController: AbortController | null = null;

let recheck: number | undefined;

function syncPlayback(): void {
  window.clearTimeout(recheck);
  recheck = undefined;
  updateDockFrost();
  const snapshot = AppState.playbackSnapshot;
  if (!snapshot || (document.visibilityState !== "visible" && !AppState.isPictureInPictureOpen)) return;

  const karaoke = isKaraokeActive();
  if (!karaoke && !AppState.areLyricsTicking) return;
  const playback = currentPlayback();
  const delay = karaoke ? tickKaraoke(playback) : Infinity;
  tickMainView(playback);
  if (snapshot.isPlaying) recheck = window.setTimeout(syncPlayback, Math.min(LYRICS_HOST_RECHECK_MS, delay));
}

async function requestWakeLock(): Promise<void> {
  if (!("wakeLock" in navigator)) {
    logError("Wake Lock API not supported in this browser.");
    return;
  }

  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
    });
  } catch (err) {
    logError("Wake Lock request failed:", err);
  }
}

function handleVisibilityChange(): void {
  if (document.visibilityState === "visible" && wakeLock === null) {
    requestWakeLock();
  }
}

function initWakeLock(): void {
  requestWakeLock();
  document.addEventListener("visibilitychange", handleVisibilityChange);
}

function cleanupWakeLock(): void {
  if (wakeLock) {
    wakeLock.release();
    wakeLock = null;
  }
  document.removeEventListener("visibilitychange", handleVisibilityChange);
}

type FullscreenCallback = () => void;

const fullscreenEnterCallbacks: FullscreenCallback[] = [];
const fullscreenExitCallbacks: FullscreenCallback[] = [];

function refreshFullscreenThemes() {
  refreshThemeFullscreen();
  refreshInstrumentalFilter();
}

function ensureFullscreenObserver(): void {
  if (fullscreenObserver) return;

  const appLayout = document.querySelector("ytmusic-app-layout");
  if (!appLayout) {
    setTimeout(ensureFullscreenObserver, 1000);
    return;
  }

  let wasFullscreen = appLayout.hasAttribute("player-fullscreened");

  fullscreenObserver = new MutationObserver(() => {
    const isFullscreen = appLayout.hasAttribute("player-fullscreened");

    if (!wasFullscreen && isFullscreen) {
      fullscreenEnterCallbacks.forEach(cb => cb());
    } else if (wasFullscreen && !isFullscreen) {
      fullscreenExitCallbacks.forEach(cb => cb());
    }

    refreshFullscreenThemes();
    wasFullscreen = isFullscreen;
  });

  fullscreenObserver.observe(appLayout, { attributes: true, attributeFilter: ["player-fullscreened", "blyrics-dfs"] });
}

export function onFullscreenChange(onEnter: FullscreenCallback, onExit: FullscreenCallback): void {
  fullscreenEnterCallbacks.push(onEnter);
  fullscreenExitCallbacks.push(onExit);
  ensureFullscreenObserver();
}

export function isPlayerFullscreened(): boolean {
  return document.querySelector("ytmusic-app-layout")?.hasAttribute("player-fullscreened") ?? false;
}

export function setupWakeLockForFullscreen(): void {
  onFullscreenChange(
    () => initWakeLock(),
    () => cleanupWakeLock()
  );
}

/**
 * Enables the lyrics tab and prevents it from being disabled by YouTube Music.
 * Sets up a MutationObserver to watch for attribute changes.
 */
export function enableLyricsTab(): void {
  const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1] as HTMLElement;
  if (!tabSelector) {
    setTimeout(() => {
      enableLyricsTab();
    }, 1000);
    return;
  }

  if (lyricsTabObserver) {
    lyricsTabObserver.disconnect();
  }

  const enable = () => {
    tabSelector.removeAttribute("disabled");
    tabSelector.setAttribute("aria-disabled", "false");
  };
  enable();
  lyricsTabObserver = new MutationObserver(enable);
  lyricsTabObserver.observe(tabSelector, { attributeFilter: ["disabled"] });
}

/**
 * Disables the inert attribute on the side panel when entering fullscreen.
 * Ensures lyrics tab remains accessible in fullscreen mode.
 */
export function disableInertWhenFullscreen(): void {
  const panelElem = document.getElementById("side-panel");
  if (!panelElem) {
    setTimeout(() => {
      disableInertWhenFullscreen();
    }, 1000);
    return;
  }

  if (inertObserver) {
    inertObserver.disconnect();
  }

  inertObserver = new MutationObserver(() => {
    onFullScreenDisabled(
      () => {},
      () => {
        panelElem.removeAttribute("inert");
        const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1] as HTMLElement;
        if (!tabSelector || tabSelector.getAttribute("aria-selected") === "true") return;
        selectLyricsTab(tabSelector);
        currentTab = 1;
        if (AppState.areLyricsLoaded) {
          AppState.areLyricsTicking = true;
          syncPlayback();
        }
      }
    );
  });
  inertObserver.observe(panelElem, { attributeFilter: ["inert"] });
  panelElem.removeAttribute("inert");
}

let currentTab = 0;
let scrollPositions = [0, 0, 0];
let isSelectingLyricsTab = false;

/**
 * Opens the lyrics tab for the extension itself. Its callers load and tick the lyrics on their own,
 * so this must not run what a reader's click on the tab does (see lyricReloader).
 */
function selectLyricsTab(tab: HTMLElement): void {
  isSelectingLyricsTab = true;
  tab.click();
  isSelectingLyricsTab = false;
  getResumeScrollElement().classList.remove("blyrics-hidden");
}

/**
 * Sets up tab click handlers and manages scroll positions between tabs.
 * Handles lyrics reloading when the lyrics tab is clicked.
 */
export function lyricReloader(): void {
  if (hasInitializedLyricReloader) {
    return;
  }

  // The whole tab rather than its label: a click on the padding or from the keyboard lands on the tab.
  const tabs = document.getElementsByClassName(TAB_HEADER_CLASS);

  const [tab1, tab2, tab3] = Array.from(tabs);

  if (tab1 !== undefined && tab2 !== undefined && tab3 !== undefined) {
    hasInitializedLyricReloader = true;

    // In the capture phase, to save the leaving tab's scroll before YouTube Music switches tabs.
    const onReaderClick = (tab: Element, handle: () => void) =>
      tab.addEventListener("click", () => !isSelectingLyricsTab && handle(), { capture: true });

    for (let i = 0; i < tabs.length; i++) {
      onReaderClick(tabs[i], () => {
        const tabRenderer = document.querySelector(TAB_RENDERER_SELECTOR) as HTMLElement;
        scrollPositions[currentTab] = tabRenderer.scrollTop;
        tabRenderer.scrollTop = scrollPositions[i];
        setTimeout(() => {
          tabRenderer.scrollTop = scrollPositions[i];
          // Don't start ticking until we set the height
          AppState.areLyricsTicking = AppState.areLyricsLoaded && i === 1;
          if (i === 1) {
            mainView.renderer?.setHidden(false);
            syncPlayback();
          }
        }, 0);
        currentTab = i;

        if (i !== 1) {
          AppState.areLyricsTicking = false;
          mainView.renderer?.setHidden(true);
        }
        getResumeScrollElement().classList.toggle("blyrics-hidden", i !== 1);
      });
    }

    onReaderClick(tab2, () => {
      if (!AppState.areLyricsLoaded) {
        logCore(LYRICS_TAB_CLICKED_LOG);
        reloadLyrics();
        setTimeout(() => document.dispatchEvent(new Event("blyrics-request-player-time")), 0);
      }
    });

    onReaderClick(tab1, revealQueueAutoplaySection);
  } else {
    setTimeout(() => lyricReloader(), 1000);
  }
}

let prefetch: {
  videoId: string;
  firstSeen: number;
  thumbnailWarmed?: boolean;
  artworkWarmed?: boolean;
} | null = null;

function updatePrefetch(detail: PlayerDetails): void {
  if (AppState.lastLoadedVideoId !== detail.videoId) return;
  const nextId = getQueueVideoId(detail.nextQueueItem);
  if (prefetch && prefetch.videoId !== nextId) {
    cancelPrefetch();
    prefetch = null;
  }
  if (!nextId || nextId === detail.videoId || !AppState.areLyricsLoaded) return;

  prefetch ??= { videoId: nextId, firstSeen: performance.now() };

  const fallback =
    performance.now() - prefetch.firstSeen >= PREFETCH_METADATA_WAIT_MS ? detail.nextQueueItem : undefined;
  const next = getPrefetchSong(nextId, fallback);
  if (!next || !next.artist || next.id === detail.videoId || next.counterpartVideoId === detail.videoId) return;

  if (AppState.isPictureInPictureOpen && !prefetch.artworkWarmed && next.thumbnail?.url) {
    preloadArtwork(next.thumbnail.url);
    prefetch.artworkWarmed = true;
  }
  if (!prefetch.thumbnailWarmed) {
    preloadHighResThumbnail(next.smallThumbnail);
    prefetch.thumbnailWarmed = true;
  }
  prefetchLyrics(next, Number(detail.duration) - detail.currentTime);
}

function updateSongDetails(detail: PlayerDetails, signal: AbortSignal): void {
  AppState.queueSongDetailsInjection = !document.getElementById("main-panel");
  if (AppState.queueSongDetailsInjection) return;
  injectSongAttributes(detail.song, detail.artist);
  void getSongAlbum(detail.videoId, signal).then(album => {
    if (album && !signal.aborted) injectSongAttributes(detail.song, detail.artist, album);
  });
}

function updateSongArtwork(detail: PlayerDetails, signal: AbortSignal): void {
  setArtworkTrack();
  const videoId = detail.videoId;
  const applyArtwork = (songMetadata: VideoMetadata | null) => {
    if (signal.aborted || AppState.lastVideoId !== videoId) return;

    setArtworkTrack({
      title: songMetadata?.title || detail.song,
      artist: songMetadata?.artist || detail.artist,
      album: songMetadata?.album || "",
      duration: Math.round(songMetadata?.durationMs ? songMetadata.durationMs / 1000 : Number(detail.duration)),
    });
    if (songMetadata) {
      setThemeArtwork(songMetadata.smallThumbnail.url);
      addThumbnail(songMetadata.smallThumbnail);
    } else {
      const fallback = showYtThumbnail();
      if (fallback) setThemeArtwork(fallback);
    }
  };
  void getArtworkMetadata(videoId, 250, signal, () => applyArtwork(null)).then(metadata => {
    if (metadata) applyArtwork(metadata);
  });
}

/**
 * Initializes the main player time event listener.
 * Handles video changes, lyric injection, and player state updates.
 */
export function initializeLyrics(): void {
  if (hasInitializedLyrics) {
    return;
  }
  hasInitializedLyrics = true;

  document.addEventListener("fullscreenchange", refreshFullscreenThemes);
  document.addEventListener("braccato:dynamic-range", event => {
    refreshInstrumentalFilter({ hdr: (event as CustomEvent<{ hdr: boolean }>).detail.hdr });
  });
  document.addEventListener("visibilitychange", syncPlayback);

  let early: ReturnType<typeof readyPrefetch> = null;
  document.addEventListener("blyrics-player-video-id", event => {
    const videoId = (event as CustomEvent<string>).detail;
    if (videoId !== prefetch?.videoId || videoId === AppState.lastVideoId || document.hidden || isAdPlaying()) return;
    if (document.getElementsByClassName(TAB_HEADER_CLASS)[1]?.getAttribute("aria-selected") !== "true") return;
    const next = readyPrefetch(videoId);
    if (!next) return;

    metadataAbortController?.abort();
    resetThumbnailState();
    prefetch = null;
    early = next;
    AppState.lastVideoId = videoId;
    AppState.lastVideoDetails = null;
    AppState.lyricInjectionFailed = false;
    AppState.queueLyricInjection = false;
    // The outgoing clock may still be at the end of the previous song.
    AppState.playbackSnapshot = {
      currentTimeS: 0,
      durationS: next.prefetched.duration,
      wallTime: Date.now(),
      playbackRate: 1,
      isPlaying: false,
    };
    handleModifications(next);
  });

  // @ts-ignore
  document.addEventListener("blyrics-send-player-time", (event: CustomEvent<PlayerDetails>) => {
    const detail = event.detail;
    if (early || (AppState.playbackSnapshot?.isPlaying ?? false) !== detail.playing) {
      refreshInstrumentalFilter({ isPlaying: detail.playing });
    }
    AppState.playbackSnapshot = playbackSnapshot(detail);
    updateFullscreenControlsSnapshot(AppState.playbackSnapshot);

    const currentVideoId = detail.videoId;
    const currentVideoDetails = detail.song + " " + detail.artist;

    if (currentVideoId !== AppState.lastVideoId || currentVideoDetails !== AppState.lastVideoDetails) {
      const switching = currentVideoId !== AppState.lastVideoId;
      const started = !switching && !AppState.lyricInjectionFailed && early?.videoId === currentVideoId ? early : null;
      if (started) started.confirm(detail);
      else AppState.areLyricsTicking = false;
      early = null;
      if (switching) AppState.lyricAbortController?.abort("Player changed songs");
      AppState.lastVideoId = currentVideoId;
      AppState.lastVideoDetails = currentVideoDetails;
      resetThumbnailState();
      metadataAbortController?.abort();
      if (!detail.song || !detail.artist) {
        logCore("Lyrics switched: Still waiting for metadata ", detail.videoId);
        return;
      }
      logCore(SONG_SWITCHED_LOG, detail.videoId);

      AppState.queueLyricInjection = !started;
      AppState.queueSongDetailsInjection = false;
      cancelPrefetch(currentVideoId);
      prefetch = null;

      const abortController = new AbortController();
      metadataAbortController = abortController;

      const updateDetails = () => {
        if (abortController.signal.aborted) return;
        updateSongArtwork(detail, abortController.signal);
        updateSongDetails(detail, abortController.signal);
      };
      if ((switching || started) && !document.hidden) {
        // Measuring the thumbnail and rebuilding fullscreen controls can force layout of the entire player.
        requestAnimationFrame(() => setTimeout(updateDetails, 0));
      } else updateDetails();
    } else if (AppState.queueSongDetailsInjection && metadataAbortController) {
      updateSongDetails(detail, metadataAbortController.signal);
    }

    updatePrefetch(detail);

    if (AppState.lyricInjectionFailed && !isLyricsWantedOffTab()) {
      const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1];
      if (tabSelector && tabSelector.getAttribute("aria-selected") !== "true") {
        return; // wait to resolve until tab is visible
      }
    }

    if (AppState.queueLyricInjection || AppState.lyricInjectionFailed) {
      const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1] as HTMLElement;
      if (tabSelector) {
        AppState.queueLyricInjection = false;
        AppState.lyricInjectionFailed = false;
        if (tabSelector.getAttribute("aria-selected") !== "true") {
          onAutoSwitchEnabled(() => {
            selectLyricsTab(tabSelector);
            logCore(AUTO_SWITCH_ENABLED_LOG);
          });
        }
        handleModifications(detail);
      }
    }

    syncPlayback();
  });
  document.dispatchEvent(new Event("blyrics-request-player-time"));
}

/**
 * Handles scroll events on the tab renderer.
 * Manages autoscroll pause/resume functionality.
 */
export function scrollEventHandler(this: HTMLElement): void {
  updateDockFrost();
  const tabSelector = AppState.lyricData?.tabSelector;
  if (!tabSelector || tabSelector.getAttribute("aria-selected") !== "true" || !AppState.areLyricsTicking) {
    return;
  }
  if (isSongChangeReset(this.scrollTop, window.location.search, AppState.lastVideoId)) return;

  mainView.noteUserScroll();
}

/**
 * Sets up a keyboard handler to intercept 'f' key presses on non-player pages.
 * When pressed, navigates to the player page first, then triggers fullscreen.
 * This ensures Better Lyrics can display properly in fullscreen mode.
 * Also sets up a listener to return to the previous view when exiting fullscreen.
 */
export function setupHomepageFullscreenHandler(): void {
  if (hasInitializedHomepageFullscreen) {
    return;
  }
  hasInitializedHomepageFullscreen = true;

  document.addEventListener(
    "keydown",
    (event: KeyboardEvent) => {
      if (event.key !== "f" && event.key !== "F") {
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const target = event.target as HTMLElement;
      const isTypingInInput = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;

      if (isTypingInInput) {
        return;
      }

      interceptFullscreenAction(event);
    },
    { capture: true }
  );

  setupFullscreenExitListener();
  setupMiniplayerFullscreenHandler();
}

function interceptFullscreenAction(event: Event): void {
  if (isPlayerPageOpen()) {
    return;
  }

  if (!AppState.lastVideoId) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  if (event instanceof KeyboardEvent) {
    event.stopImmediatePropagation();
  }

  if (isNavigating()) {
    return;
  }

  openPlayerPageForFullscreen().then(() => {
    triggerFullscreen();
  });
}

function setupFullscreenExitListener(): void {
  const appLayout = document.querySelector("ytmusic-app-layout");
  if (!appLayout) {
    setTimeout(setupFullscreenExitListener, 1000);
    return;
  }

  if (fullscreenExitObserver) {
    fullscreenExitObserver.disconnect();
  }

  let wasFullscreen = false;

  fullscreenExitObserver = new MutationObserver(() => {
    const currentState = appLayout.getAttribute("player-ui-state");
    const isFullscreen = currentState === "FULLSCREEN";

    if (wasFullscreen && !isFullscreen) {
      closePlayerPageIfOpenedForFullscreen();
    }

    wasFullscreen = isFullscreen;
  });

  fullscreenExitObserver.observe(appLayout, { attributes: true, attributeFilter: ["player-ui-state"] });
}

function triggerFullscreen(): void {
  const fullscreenButton = document.querySelector(FULLSCREEN_BUTTON_SELECTOR) as HTMLElement;

  if (fullscreenButton) {
    fullscreenButton.click();
  } else {
    const keyEvent = new KeyboardEvent("keydown", {
      key: "f",
      code: "KeyF",
      keyCode: 70,
      which: 70,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(keyEvent);
  }
}

function setupMiniplayerFullscreenHandler(): void {
  const fullscreenButton = document.querySelector("#song-media-window .fullscreen-button") as HTMLElement;
  if (!fullscreenButton) {
    setTimeout(setupMiniplayerFullscreenHandler, 1000);
    return;
  }

  fullscreenButton.addEventListener("click", interceptFullscreenAction, { capture: true });
}

export function setupAltHoverHandler(): void {
  if (hasInitializedAltHover) {
    return;
  }
  hasInitializedAltHover = true;

  const updateAltState = (isAltPressed: boolean) => {
    const lyricsWrapper = document.getElementById(LYRICS_WRAPPER_ID);
    if (!lyricsWrapper) return;

    if (isAltPressed) {
      lyricsWrapper.setAttribute("blyrics-alt-hover", "");
    } else {
      lyricsWrapper.removeAttribute("blyrics-alt-hover");
    }
  };

  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Alt") {
      updateAltState(true);
    }

    if (e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
      const tabSelector = document.getElementsByClassName(TAB_HEADER_CLASS)[1];
      const isLyricsTabActive = tabSelector?.getAttribute("aria-selected") === "true";
      const isFullscreen = document.querySelector("ytmusic-app-layout")?.hasAttribute("player-fullscreened");
      if ((isLyricsTabActive || isFullscreen) && AppState.isDockOffsetEnabled) {
        const step = e.shiftKey ? OFFSET_STEP_LARGE : OFFSET_STEP;
        adjustLyricOffset(e.code === "BracketLeft" ? -step : step);
        wakeDockIdle();
        e.preventDefault();
      }
    }
  });

  document.addEventListener("keyup", (e: KeyboardEvent) => {
    if (e.key === "Alt") {
      updateAltState(false);
    }
  });

  window.addEventListener("blur", () => {
    updateAltState(false);
  });
}

export function setUpVideoModeListener(): void {
  const playerPage = document.querySelector("#player-page");
  if (!playerPage) {
    setTimeout(setUpVideoModeListener, 1000);
    return;
  }

  videoModeObserver?.disconnect();

  const syncVideoMode = () => {
    const isVideo = playerPage.hasAttribute("video-mode");
    playerPage.toggleAttribute("blyrics-video-mode", isVideo);
    document.querySelector("ytmusic-app-layout")?.toggleAttribute("blyrics-video-mode", isVideo);
    syncKaraoke();
  };

  videoModeObserver = new MutationObserver(syncVideoMode);
  videoModeObserver.observe(playerPage, { attributes: true, attributeFilter: ["video-mode"] });
  syncVideoMode();
  logCore("Set up video mode observer");
}
