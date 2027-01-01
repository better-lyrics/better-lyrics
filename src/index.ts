import { INITIALIZE_LOG } from "@constants";
import { guardContentScriptGpu } from "@core/browser";
import { injectI18nCssVars, subscribeToLocaleChanges } from "@core/i18n";
import { prewarmAuthenticationToken } from "@modules/lyrics/providers/unified";
import { initializeOffsets } from "@modules/ui/lyricsDock/offset";
import { initProviders } from "@modules/lyrics/providers/shared";
import { disposeKaraoke, syncKaraoke } from "@modules/karaoke/karaokeView";
import { setupRequestSniffer } from "@modules/lyrics/requestSniffer/requestSniffer";
import { disposeSerialDisplay } from "@modules/serialDisplay/serialDisplay";
import { applyPlaybackSettings, listenForPopupMessages, loadInitialPlaybackSettings } from "@modules/settings/settings";
import {
  cleanup as cleanupLyrics,
  injectHeadTags,
  hideDockWhenLyricsUnavailable,
  observeLyricsPageType,
  setupAdObserver,
  setupFullscreenPlayerBarReveal,
  unmountDock,
} from "@modules/ui/dom";
import { disposeThemeSongObserver, observeThemeSong } from "@modules/ui/themeSongCompat";
import {
  disableInertWhenFullscreen,
  enableLyricsTab,
  initializeLyrics,
  lyricReloader,
  onFullscreenChange,
  setUpVideoModeListener,
  setupAltHoverHandler,
  setupHomepageFullscreenHandler,
  setupWakeLockForFullscreen,
} from "@modules/ui/observer";
import {
  disposePictureInPictureBrowserController,
  initializePictureInPictureAutoRestore,
  mirrorNativeMiniPlayerButton,
  publishPictureInPictureResources,
} from "@modules/ui/pictureInPicture/browserController";
import { subscribeToCustomStyles, watchAlbumFallback } from "@modules/ui/styleInjector";
import { disposeThemeTransitions } from "@modules/ui/themeTransitions";
import { watchAnimatedArtwork } from "@modules/ui/animatedArtwork";
import { watchPlayerBackground } from "@modules/ui/playerBackground";
import { loadLyricsRenderer } from "@modules/ui/rendererWasm";
import { logCore } from "@core/logger";
import { startVideoQualitySettingsBridge } from "@modules/settings/videoQualityBridge";

/**
 * Initializes the BetterLyrics extension by setting up all required components.
 * This method orchestrates the setup of logging, DOM injection, observers, settings,
 * storage, and lyric providers.
 */
async function modify(signal: AbortSignal, rendererReady: Promise<void>): Promise<void> {
  const settings = await loadInitialPlaybackSettings(signal, Promise.all([injectHeadTags(), rendererReady]));
  if (signal.aborted) return;
  document.documentElement.toggleAttribute("data-lyrics-ytmusic", true);
  observeThemeSong();
  injectI18nCssVars();
  subscribeToLocaleChanges(signal, publishPictureInPictureResources);
  publishPictureInPictureResources();
  setupAdObserver();
  enableLyricsTab();
  observeLyricsPageType();
  hideDockWhenLyricsUnavailable();
  setupHomepageFullscreenHandler();
  setupWakeLockForFullscreen();
  applyPlaybackSettings(settings);
  initProviders(settings.preferredProviderList);
  onFullscreenChange(syncKaraoke, syncKaraoke);
  subscribeToCustomStyles();
  listenForPopupMessages();
  lyricReloader();
  initializeLyrics();
  disableInertWhenFullscreen();
  setupAltHoverHandler();
  prewarmAuthenticationToken();
  setUpVideoModeListener();
  logCore(
    INITIALIZE_LOG,
    "background: rgba(10,11,12,1) ; color: rgba(214, 250, 214,1) ; padding: 0.5rem 0.75rem; border-radius: 0.5rem; font-size: 1rem; "
  );
}

/**
 * Initializes the application by setting up the DOM content loaded event listener.
 * Entry point for the BetterLyrics extension.
 */
function init(): () => void {
  guardContentScriptGpu(window);
  const rendererReady = loadLyricsRenderer();
  const stopArtwork = watchAnimatedArtwork();
  const stopBackground = watchPlayerBackground(rendererReady);
  const stopAlbumFallback = watchAlbumFallback();
  const cleanupVideoQualitySettings = startVideoQualitySettingsBridge();
  const controller = new AbortController();
  initializeOffsets(controller.signal);
  let modifyStarted = false;
  const runModify = (): void => {
    if (modifyStarted || controller.signal.aborted) return;
    modifyStarted = true;
    void modify(controller.signal, rendererReady);
  };

  initializePictureInPictureAutoRestore();
  mirrorNativeMiniPlayerButton();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", runModify, { once: true });
  } else {
    runModify();
  }

  const cleanupRequestSniffer = setupRequestSniffer();
  const cleanupPlayerBarReveal = setupFullscreenPlayerBarReveal();
  return () => {
    controller.abort();
    cleanupVideoQualitySettings();
    document.removeEventListener("DOMContentLoaded", runModify);
    cleanupRequestSniffer();
    disposePictureInPictureBrowserController();
    disposeSerialDisplay();
    if (document.querySelector('[data-extension-root="true"]')) cleanupLyrics();
    unmountDock();
    cleanupPlayerBarReveal();
    disposeKaraoke();
    disposeThemeSongObserver();
    disposeThemeTransitions();
    stopArtwork();
    stopBackground();
    stopAlbumFallback();
  };
}

/**
 * Extension.js content-script entrypoint. The framework invokes this function
 * and runs the returned cleanup before reinjecting an updated build.
 */
export default function initializeBetterLyrics(): () => void {
  return init();
}
