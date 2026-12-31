import { MINI_PLAYER_BUTTON_SELECTOR, PICTURE_IN_PICTURE_TOGGLE_SELECTOR } from "@constants";
import { AppState } from "@core/appState";
import { versionedStylesheetUrl } from "@core/extensionStylesheet";
import { t } from "@core/i18n";
import { getStorage } from "@core/storage";
import { getArtworkMetadata } from "@modules/lyrics/requestSniffer/requestSniffer";
import { resumeAllAutoscroll } from "@modules/ui/lyricsRenderer";
import { rendererWasmDataUrl } from "@modules/ui/rendererWasm";
import { isThemeFont, requestLyricFont } from "@modules/ui/lyricFont";
import { onSignal, sendFont, sendInit, sendMetadata } from "@modules/ui/pictureInPicture/bridge";
import { createGatedToggle } from "@modules/ui/pictureInPicture/controller";
import { AD_UP_NEXT_SLOT } from "@modules/ui/pictureInPicture/intermissionText";
import { CONTRIBUTOR_CREDIT_LABEL_KEYS } from "@modules/lyrics/contributorCredit";
import { publishPictureInPictureLyrics } from "@modules/ui/pictureInPicture/lyricsPublisher";
import { DEFAULT_ARTWORK_TRANSITION, DEFAULT_TEXT_TRANSITION } from "@modules/ui/pictureInPicture/lyricsView";
import { createPictureInPictureHost } from "@modules/ui/pictureInPicture/pipHost";
import { DEFAULT_WINDOW_LAYOUT } from "@modules/ui/pictureInPicture/windowSize";
import type { PictureInPictureToggle, PictureInPictureViewDependencies } from "@modules/ui/pictureInPicture/types";
import { type LogSink, logCore, logError } from "@core/logger";
import { KARAOKE_DEFAULTS } from "@modules/karaoke/defaults";

const STYLESHEET_PATH = "css/blyrics/picture-in-picture.css";
const LYRIC_STYLESHEET_PATH = "css/blyrics/index.css";
const PIP_STRING_KEYS = [
  "picture_in_picture_open",
  "lyrics_searching",
  "lyrics_writtenBy",
  "picture_in_picture_previous",
  "picture_in_picture_play",
  "picture_in_picture_pause",
  "picture_in_picture_next",
  "picture_in_picture_fitWindow",
  "picture_in_picture_adPlaying",
  "picture_in_picture_adUpNext",
  "unison_song",
  "options_display_videoTab",
  "ui_close",
  ...Object.values(CONTRIBUTOR_CREDIT_LABEL_KEYS),
] as const;
let hasInitializedAutoRestore = false;
let hasAttemptedAutoRestore = false;
let hasMirroredMiniPlayer = false;
let autoRestoreInteractionController: AbortController | null = null;
let miniPlayerInteractionController: AbortController | null = null;
let storageChangeListener: Parameters<typeof chrome.storage.onChanged.addListener>[0] | null = null;
let disposePageWorldDelegate: (() => void) | null = null;
// Held raw rather than resolved: the view is the one place that validates them,
// and a window may not exist yet when a setting changes.
let storedArtworkTransition: unknown = DEFAULT_ARTWORK_TRANSITION;
let storedTextTransition: unknown = DEFAULT_TEXT_TRANSITION;
let storedMarqueeEnabled: unknown = true;
let storedProgressBarEnabled: unknown = true;
let storedVideoEnabled: unknown = true;
let storedKaraokeEnabled: unknown = KARAOKE_DEFAULTS.isKaraokeEnabled;
let storedWindowLayout: unknown = DEFAULT_WINDOW_LAYOUT;
let isPictureInPictureEnabled = true;

const PIP_SETTING_DEFAULTS = {
  isPictureInPictureEnabled: true,
  isPictureInPictureAutoRestoreEnabled: false,
  pipArtworkTransition: DEFAULT_ARTWORK_TRANSITION,
  pipTextTransition: DEFAULT_TEXT_TRANSITION,
  pipMarqueeEnabled: true,
  pipProgressBarEnabled: true,
  pipVideoEnabled: true,
  ...KARAOKE_DEFAULTS,
  pipWindowLayout: DEFAULT_WINDOW_LAYOUT,
  isLogsEnabled: true,
} as const;

const isolatedViewDependencies: PictureInPictureViewDependencies = {
  translate: t,
  getArtworkMetadata,
  resetScrollResume: resumeAllAutoscroll,
  get log(): LogSink {
    return logCore;
  },
};

function markPictureInPictureOpened(): void {
  AppState.isPictureInPictureOpen = true;
  // The window builds from the lyrics the fetch retains, so a song that never got as far as an
  // injection has to be asked for now, whichever side panel tab the user is on.
  if (!AppState.areLyricsLoaded || AppState.lastLoadedVideoId !== AppState.lastVideoId) {
    AppState.queueLyricInjection = true;
  }
  // A window opened mid-song has to be given the lyrics that are already on screen; nothing else
  // will publish them until the next injection.
  publishPictureInPictureLyrics();
}

function markPictureInPictureClosed(): void {
  AppState.isPictureInPictureOpen = false;
}

function injectStylesheet(pipWindow: Window, stylesheet: string): void {
  const style = pipWindow.document.createElement("style");
  style.textContent = stylesheet;
  pipWindow.document.head.appendChild(style);
}

async function loadStylesheet(): Promise<string> {
  const response = await fetch(versionedStylesheetUrl(STYLESHEET_PATH));
  if (!response.ok) throw new Error(`Document Picture-in-Picture stylesheet failed to load: ${response.status}`);
  return response.text();
}

function reportFailure(message: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  logError(`${message}: ${detail}`);
}

// Gecko hands a content script a cross-origin wrapper on the Picture-in-Picture window, so nothing
// in this world can script it (bugzilla 2045666 and 2053139, fixed upstream in Firefox 154). The
// page world is unaffected on every version, so Gecko always delegates and Chromium never does.
// `wrappedJSObject` is the Xray marker that identifies the sandbox with the restriction.
let rendererSent = false;
const delegatesToPageWorld = "wrappedJSObject" in window;

const activeController: PictureInPictureToggle = delegatesToPageWorld
  ? createPageWorldDelegate()
  : createPictureInPictureHost({
      view: isolatedViewDependencies,
      artworkTransition: () => storedArtworkTransition,
      textTransition: () => storedTextTransition,
      marqueeEnabled: () => storedMarqueeEnabled,
      progressBarEnabled: () => storedProgressBarEnabled,
      videoEnabled: () => storedVideoEnabled,
      karaokeEnabled: () => storedKaraokeEnabled,
      windowLayout: () => storedWindowLayout,
      windowTitle: () => t("picture_in_picture_open"),
      lyricsStylesheetUrl: () => versionedStylesheetUrl(LYRIC_STYLESHEET_PATH),
      loadStylesheet,
      injectStylesheet,
      onOpened: markPictureInPictureOpened,
      onClosed: markPictureInPictureClosed,
      reportFailure,
    });

export const pictureInPictureController = createGatedToggle(activeController, () => isPictureInPictureEnabled);

// The page world owns the window and already acted on the same click via its own capture listener,
// so toggling here would open a second one. This exists to keep the dock button rendering and to
// report the state the page world reports back.
function createPageWorldDelegate(): PictureInPictureToggle {
  let isOpen = false;
  disposePageWorldDelegate = onSignal(signal => {
    if (signal.type === "opened") {
      isOpen = true;
      markPictureInPictureOpened();
    } else if (signal.type === "closed") {
      isOpen = false;
      markPictureInPictureClosed();
    } else if (signal.type === "reset-scroll") {
      resumeAllAutoscroll();
    } else if (
      isOpen &&
      signal.type === "want-font" &&
      typeof signal.id === "string" &&
      (isThemeFont(signal.id) || /^(?:(?:jp|sc|tc|kr)-\d{1,3}|[a-z]+(?:-ext)?)$/.test(signal.id))
    ) {
      void requestLyricFont(signal.id).then(
        data => sendFont(signal.id, data),
        () => sendFont(signal.id, null)
      );
    } else if (signal.type === "want-metadata") {
      void getArtworkMetadata(signal.videoId, 250).then(metadata =>
        sendMetadata({ requestId: signal.requestId, metadata })
      );
    } else if (signal.type === "ready") {
      rendererSent = false;
      publishPictureInPictureResources();
      publishPictureInPictureLyrics();
    }
  });

  return {
    isSupported: () => "documentPictureInPicture" in window,
    isOpen: () => isOpen,
    toggle: () => undefined,
  };
}

// The page world caches this payload, so the strings must be resolved after the locale override has
// loaded. `modify()` calls this again once it has; the `ready` handshake only bootstraps the toggle.
export function publishPictureInPictureResources(): void {
  if (!delegatesToPageWorld) return;
  getStorage(PIP_SETTING_DEFAULTS, async items => {
    let rendererWasm: string | undefined;
    if (!rendererSent) {
      try {
        const dataUrl = await rendererWasmDataUrl();
        // Several settings reads can be waiting for the same bootstrap.
        if (!rendererSent) rendererWasm = dataUrl;
      } catch (error) {
        logError("Failed to load Picture-in-Picture renderer", error);
        return;
      }
    }
    sendInit({
      strings: Object.fromEntries(
        PIP_STRING_KEYS.map(key => [key, key === "picture_in_picture_adUpNext" ? t(key, AD_UP_NEXT_SLOT) : t(key)])
      ),
      lyricsStylesheetUrl: versionedStylesheetUrl(LYRIC_STYLESHEET_PATH),
      pipStylesheetUrl: versionedStylesheetUrl(STYLESHEET_PATH),
      enabled: items.isPictureInPictureEnabled !== false,
      autoRestoreEnabled: Boolean(items.isPictureInPictureAutoRestoreEnabled),
      artworkTransition: String(items.pipArtworkTransition),
      textTransition: String(items.pipTextTransition),
      marqueeEnabled: items.pipMarqueeEnabled !== false,
      progressBarEnabled: items.pipProgressBarEnabled !== false,
      videoEnabled: items.pipVideoEnabled !== false,
      karaokeEnabled: items.isKaraokeEnabled !== false,
      windowLayout: String(items.pipWindowLayout),
      logsEnabled: items.isLogsEnabled !== false,
      rendererWasm,
    });
    rendererSent = true;
  });
}

function disarmAutoRestore(): void {
  autoRestoreInteractionController?.abort();
  autoRestoreInteractionController = null;
}

function armAutoRestore(): void {
  if (
    hasAttemptedAutoRestore ||
    autoRestoreInteractionController ||
    pictureInPictureController.isOpen() ||
    !pictureInPictureController.isSupported()
  ) {
    return;
  }

  const controller = new AbortController();
  autoRestoreInteractionController = controller;
  const attemptOpen = (event: Event): void => {
    if (!event.isTrusted || hasAttemptedAutoRestore) return;
    if (
      event instanceof KeyboardEvent &&
      (event.key === "Escape" ||
        event.key === "Alt" ||
        event.key === "Control" ||
        event.key === "Meta" ||
        event.key === "Shift")
    ) {
      return;
    }
    hasAttemptedAutoRestore = true;
    disarmAutoRestore();
    const target = event.target;
    if (target instanceof Element && target.closest(PICTURE_IN_PICTURE_TOGGLE_SELECTOR)) return;
    if (!pictureInPictureController.isOpen()) pictureInPictureController.toggle();
  };

  // Must be click, not pointerdown: pointerdown only grants transient user activation for a
  // mouse, so a touch or pen tap would spend the single attempt on a request that cannot resolve.
  document.addEventListener("click", attemptOpen, { capture: true, signal: controller.signal });
  document.addEventListener("keydown", attemptOpen, { capture: true, signal: controller.signal });
}

export function initializePictureInPictureAutoRestore(): void {
  if (hasInitializedAutoRestore) return;
  hasInitializedAutoRestore = true;

  if (delegatesToPageWorld) {
    getStorage(PIP_SETTING_DEFAULTS, items => {
      isPictureInPictureEnabled = items.isPictureInPictureEnabled !== false;
    });

    storageChangeListener = (changes, areaName) => {
      if (areaName !== "sync") return;
      if (changes.isPictureInPictureEnabled) {
        isPictureInPictureEnabled = changes.isPictureInPictureEnabled.newValue !== false;
      }
      if (Object.keys(PIP_SETTING_DEFAULTS).some(key => changes[key])) {
        publishPictureInPictureResources();
      }
    };
    chrome.storage.onChanged.addListener(storageChangeListener);
    return;
  }

  getStorage(PIP_SETTING_DEFAULTS, items => {
    isPictureInPictureEnabled = items.isPictureInPictureEnabled !== false;
    if (items.isPictureInPictureAutoRestoreEnabled) armAutoRestore();
    storedArtworkTransition = items.pipArtworkTransition;
    storedTextTransition = items.pipTextTransition;
    storedMarqueeEnabled = items.pipMarqueeEnabled;
    storedProgressBarEnabled = items.pipProgressBarEnabled;
    storedVideoEnabled = items.pipVideoEnabled;
    storedKaraokeEnabled = items.isKaraokeEnabled;
    storedWindowLayout = items.pipWindowLayout;
  });

  storageChangeListener = (changes, areaName) => {
    if (areaName !== "sync") return;

    if (changes.isPictureInPictureEnabled) {
      isPictureInPictureEnabled = changes.isPictureInPictureEnabled.newValue !== false;
      if (!isPictureInPictureEnabled) {
        disarmAutoRestore();
        if (activeController.isOpen()) activeController.toggle();
      }
    }

    if (changes.pipArtworkTransition) {
      storedArtworkTransition = changes.pipArtworkTransition.newValue ?? DEFAULT_ARTWORK_TRANSITION;
    }

    if (changes.pipTextTransition) {
      storedTextTransition = changes.pipTextTransition.newValue ?? DEFAULT_TEXT_TRANSITION;
    }

    if (changes.pipMarqueeEnabled) {
      storedMarqueeEnabled = changes.pipMarqueeEnabled.newValue ?? true;
    }

    if (changes.pipProgressBarEnabled) {
      storedProgressBarEnabled = changes.pipProgressBarEnabled.newValue ?? true;
    }

    if (changes.pipVideoEnabled) {
      storedVideoEnabled = changes.pipVideoEnabled.newValue ?? true;
    }

    if (changes.isKaraokeEnabled) {
      storedKaraokeEnabled = changes.isKaraokeEnabled.newValue ?? KARAOKE_DEFAULTS.isKaraokeEnabled;
    }

    if (changes.pipWindowLayout) {
      storedWindowLayout = changes.pipWindowLayout.newValue ?? DEFAULT_WINDOW_LAYOUT;
    }

    if (!changes.isPictureInPictureAutoRestoreEnabled || hasAttemptedAutoRestore) return;
    if (changes.isPictureInPictureAutoRestoreEnabled.newValue === true) {
      armAutoRestore();
    } else {
      disarmAutoRestore();
    }
  };
  chrome.storage.onChanged.addListener(storageChangeListener);
}

// The page world runs its own copy of this against the same button when it owns the window.
export function mirrorNativeMiniPlayerButton(): void {
  if (hasMirroredMiniPlayer || delegatesToPageWorld) return;
  hasMirroredMiniPlayer = true;
  miniPlayerInteractionController = new AbortController();

  document.addEventListener(
    "click",
    event => {
      if (!pictureInPictureController.isSupported() || pictureInPictureController.isOpen()) return;
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(MINI_PLAYER_BUTTON_SELECTOR)) return;
      pictureInPictureController.toggle();
    },
    { capture: true, signal: miniPlayerInteractionController.signal }
  );
}

export function disposePictureInPictureBrowserController(): void {
  disarmAutoRestore();
  miniPlayerInteractionController?.abort();
  miniPlayerInteractionController = null;
  if (storageChangeListener) chrome.storage.onChanged.removeListener(storageChangeListener);
  storageChangeListener = null;
  disposePageWorldDelegate?.();
  disposePageWorldDelegate = null;
  const controller = pictureInPictureController as PictureInPictureToggle & { destroy?: () => void };
  controller.destroy?.();
  hasInitializedAutoRestore = false;
  hasAttemptedAutoRestore = false;
  hasMirroredMiniPlayer = false;
}
