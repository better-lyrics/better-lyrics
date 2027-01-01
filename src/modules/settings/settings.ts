import { loadLocaleOverride } from "@core/i18n";
import {
  DOCK_CLASS,
  DOCK_CONTROL_ORDER_DEFAULT,
  DOCK_DEFAULT_POSITION,
  FULLSCREEN_CONTROLS_DISABLED_ATTR,
  FULLSCREEN_CONTROLS_PINNED_ATTR,
  FULLSCREEN_IDLE_MS,
  LYRICS_DISABLED_ATTR,
  RENDERER_PORT,
} from "@constants";
import { AppState, refreshCurrentSong, reloadLyrics } from "@core/appState";
import { getStorage } from "@core/storage";
import { configureLogging, logContent, logError } from "@core/logger";
import { KARAOKE_DEFAULTS } from "@modules/karaoke/defaults";
import { SERIAL_DISPLAY_DEFAULTS } from "@modules/serialDisplay/defaults";
import { applySerialDisplaySettings } from "@modules/serialDisplay/serialDisplay";
import { migrateFullscreenControlsPref } from "@modules/settings/fullscreenControls";
import { clearCache as clearTranslationCache } from "@modules/lyrics/translation";
import { mountDock, mountVotingSegment, reloadAlbumArt, unmountDock, updateDockPosition } from "@modules/ui/dom";
import { applyGlobalOffsets, clearSongOffsets } from "@modules/ui/lyricsDock/offset";
import { observeRendererCompatibility } from "@modules/ui/lyricsRenderer";
import { isPlayerFullscreened, onFullscreenChange } from "@modules/ui/observer";
import { setStylizedAnimations } from "@modules/ui/styleInjector";

let hasInitializedMessageListener = false;

type EnableDisableCallback = () => void;

// Read the preferences that determine the first view together. The nullable
// dock fields still fall back to their old Unison keys on upgraded profiles.
const playbackDefaults = {
  uiLanguage: "auto",
  ...KARAOKE_DEFAULTS,
  isLogsEnabled: true,
  isAutoSwitchEnabled: false,
  isCursorAutoHideEnabled: true,
  isFullScreenDisabled: false,
  isStylizedAnimationsEnabled: true,
  isAlbumArtEnabled: true,
  isPassiveScrollEnabled: true,
  fullscreenControlsPref: null as string | null,
  isFullscreenControlsEnabled: true,
  isTranslateEnabled: false,
  isRomanizationEnabled: false,
  translationLanguage: "en",
  romanizationDisabledLanguages: [] as string[],
  translationDisabledLanguages: [] as string[],
  endTimeMode: "total",
  globalLyricOffset: 0,
  richsyncOffsetTrim: 0,
  lineOffsetTrim: 0,
  isControlsDockEnabled: null as boolean | null,
  controlsDockPosition: null as string | null,
  isControlsDockAutoHideInFullscreenEnabled: null as boolean | null,
  isUnisonPinnedDockEnabled: true,
  unisonPinnedDockPosition: DOCK_DEFAULT_POSITION,
  isUnisonAutoHideInFullscreenEnabled: true,
  isDockSourceEnabled: true,
  isDockTranslateEnabled: true,
  isDockRomanizeEnabled: true,
  isDockOffsetEnabled: true,
  isDockRefreshEnabled: false,
  isDockPictureInPictureEnabled: true,
  dockControlsOrder: [] as string[],
  ...SERIAL_DISPLAY_DEFAULTS,
  preferredProviderList: null as string[] | null,
};

type PlaybackSettings = typeof playbackDefaults;

async function readPlaybackSettings(): Promise<PlaybackSettings> {
  try {
    return (await chrome.storage.sync.get(playbackDefaults)) as PlaybackSettings;
  } catch (error) {
    logError("Failed to read playback settings", error);
    return playbackDefaults;
  }
}

// A sync change can arrive while the renderer or the locale catalog is loading,
// before the normal provider, language and popup listeners are installed.
export async function loadInitialPlaybackSettings(
  signal: AbortSignal,
  ready: Promise<unknown>
): Promise<PlaybackSettings> {
  let changed = false;
  const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "sync" && Object.keys(changes).some(key => Object.hasOwn(playbackDefaults, key))) changed = true;
  };
  chrome.storage.onChanged.addListener(onChange);
  try {
    let settings: PlaybackSettings;
    do {
      changed = false;
      const preferences = readPlaybackSettings();
      [settings] = await Promise.all([preferences, ready, loadLocaleOverride(preferences)]);
    } while (changed && !signal.aborted);
    return settings;
  } finally {
    chrome.storage.onChanged.removeListener(onChange);
  }
}

let applied: PlaybackSettings | undefined;

function sameList(a: string[] | null, b: string[] | null): boolean {
  return (
    a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((entry, i) => entry === b[i]))
  );
}

export function applyPlaybackSettings(items: PlaybackSettings): void {
  const previous = applied;
  applied = items;
  const probingSources = AppState.isControlsDockEnabled && AppState.isDockSourceEnabled;
  const translationChanged =
    AppState.isTranslateEnabled !== items.isTranslateEnabled ||
    AppState.isRomanizationEnabled !== items.isRomanizationEnabled ||
    AppState.translationLanguage !== (items.translationLanguage || "en") ||
    !sameList(AppState.romanizationDisabledLanguages, items.romanizationDisabledLanguages) ||
    !sameList(AppState.translationDisabledLanguages, items.translationDisabledLanguages);
  configureLogging(items.isLogsEnabled !== false);
  setCursorAutoHide(items.isCursorAutoHideEnabled);

  const pref = migrateFullscreenControlsPref(items);
  const root = document.documentElement;
  root.toggleAttribute(FULLSCREEN_CONTROLS_DISABLED_ATTR, pref === "off");
  root.toggleAttribute(FULLSCREEN_CONTROLS_PINNED_ATTR, pref === "on");
  for (const id of ["layout", "player-page"]) {
    document.getElementById(id)?.toggleAttribute(LYRICS_DISABLED_ATTR, items.isFullScreenDisabled);
  }
  setStylizedAnimations(items.isStylizedAnimationsEnabled);

  AppState.isTranslateEnabled = items.isTranslateEnabled;
  AppState.isRomanizationEnabled = items.isRomanizationEnabled;
  AppState.translationLanguage = items.translationLanguage || "en";
  AppState.romanizationDisabledLanguages = items.romanizationDisabledLanguages || [];
  AppState.translationDisabledLanguages = items.translationDisabledLanguages || [];
  AppState.endTimeMode = items.endTimeMode === "remaining" ? "remaining" : "total";
  AppState.isPassiveScrollEnabled = items.isPassiveScrollEnabled;
  AppState.isKaraokeEnabled = items.isKaraokeEnabled !== false;
  AppState.shouldInjectAlbumArt = items.isAlbumArtEnabled;
  applyDockSettings(items);
  // Applying offsets also refreshes the main, karaoke and picture-in-picture views.
  applyGlobalOffsets({
    globalLyricOffset: items.globalLyricOffset || 0,
    richsyncOffsetTrim: items.richsyncOffsetTrim || 0,
    lineOffsetTrim: items.lineOffsetTrim || 0,
  });
  if (previous?.isAlbumArtEnabled !== items.isAlbumArtEnabled) reloadAlbumArt();
  applySerialDisplaySettings(items.isSerialDisplayEnabled === true, Number(items.serialDisplayBaudRate));
  if (!previous) return;
  syncDock();
  // Presentation changes can retick the current song. Only restart selection when its inputs change.
  if (translationChanged) clearTranslationCache();
  if (
    translationChanged ||
    items.uiLanguage !== previous.uiLanguage ||
    items.isAutoSwitchEnabled !== previous.isAutoSwitchEnabled ||
    !sameList(items.preferredProviderList, previous.preferredProviderList) ||
    (!probingSources && AppState.isControlsDockEnabled && AppState.isDockSourceEnabled)
  ) {
    reloadLyrics();
  }
}

export function onAutoSwitchEnabled(enableAutoSwitch: EnableDisableCallback): void {
  getStorage({ isAutoSwitchEnabled: false }, items => {
    if (items.isAutoSwitchEnabled) {
      enableAutoSwitch();
    }
  });
}

export function onFullScreenDisabled(
  disableFullScreen: EnableDisableCallback,
  enableFullScreen: EnableDisableCallback
): void {
  getStorage({ isFullScreenDisabled: false }, items => {
    if (items.isFullScreenDisabled) {
      disableFullScreen();
    } else {
      enableFullScreen();
    }
  });
}

function trackPointerIdle(show: () => void, hide: (defer: () => void) => void) {
  let timer: number | null = null;
  let deadline = 0;

  function check(): void {
    timer = null;
    const remaining = deadline - performance.now();
    if (remaining > 0) timer = window.setTimeout(check, Math.ceil(remaining));
    else hide(defer);
  }

  function defer(): void {
    deadline = performance.now() + FULLSCREEN_IDLE_MS;
    timer ??= window.setTimeout(check, FULLSCREEN_IDLE_MS);
  }

  function wake(): void {
    show();
    defer();
  }

  function stop(): void {
    document.removeEventListener("mousemove", wake);
    if (timer !== null) window.clearTimeout(timer);
  }

  document.addEventListener("mousemove", wake);
  return { wake, stop };
}

let cursorIdle: ReturnType<typeof trackPointerIdle> | null = null;
let cursorAutoHideSettingEnabled = false;
let fullscreenCursorHandlersRegistered = false;

function detachCursorListener(): void {
  cursorIdle?.stop();
  cursorIdle = null;
  document.getElementById("layout")?.removeAttribute("cursor-hidden");
}

function attachCursorListener(): void {
  if (cursorIdle) return;
  let visible = false;
  cursorIdle = trackPointerIdle(
    () => {
      if (!visible) document.getElementById("layout")?.removeAttribute("cursor-hidden");
      visible = true;
    },
    () => {
      document.getElementById("layout")?.setAttribute("cursor-hidden", "");
      visible = false;
    }
  );
  cursorIdle.wake();
}

function syncCursorListener(): void {
  if (cursorAutoHideSettingEnabled && isPlayerFullscreened()) {
    attachCursorListener();
  } else {
    detachCursorListener();
  }
}

function setCursorAutoHide(enabled: boolean): void {
  if (!fullscreenCursorHandlersRegistered) {
    fullscreenCursorHandlersRegistered = true;
    onFullscreenChange(syncCursorListener, syncCursorListener);
  }

  cursorAutoHideSettingEnabled = enabled;
  syncCursorListener();
}

export function listenForPopupMessages(): void {
  if (hasInitializedMessageListener) {
    return;
  }
  hasInitializedMessageListener = true;

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== RENDERER_PORT) return;
    const unsubscribe = observeRendererCompatibility(active => port.postMessage(active));
    port.onDisconnect.addListener(unsubscribe);
  });

  chrome.runtime.onMessage.addListener((request, _, sendResponse) => {
    logContent("Received message:", request.action);
    if (request.action === "updateSettings") {
      void readPlaybackSettings().then(applyPlaybackSettings);
    } else if (request.action === "reloadLyrics") {
      reloadLyrics();
      sendResponse({ success: true });
    } else if (request.action === "refreshLyrics" || request.action === "clearSongOffsets") {
      const work = request.action === "refreshLyrics" ? refreshCurrentSong() : clearSongOffsets();
      work.then(
        () => sendResponse({ success: true }),
        error => {
          logContent(request.action, "failed:", error);
          sendResponse({ success: false });
        }
      );
      return true;
    }
  });
}

// Keeps only known control keys, drops duplicates, and appends any missing ones so the
// dock always has the full set regardless of stale or partial stored orders.
function normalizeDockControlsOrder(stored: unknown): string[] {
  const known = DOCK_CONTROL_ORDER_DEFAULT as readonly string[];
  const order = Array.isArray(stored) ? stored.filter(key => typeof key === "string" && known.includes(key)) : [];
  const unique = [...new Set(order)];
  for (const key of known) {
    if (!unique.includes(key)) unique.push(key);
  }
  return unique;
}

function applyDockSettings(items: PlaybackSettings): void {
  AppState.isControlsDockEnabled = items.isControlsDockEnabled ?? items.isUnisonPinnedDockEnabled ?? true;
  AppState.controlsDockPosition = items.controlsDockPosition ?? items.unisonPinnedDockPosition ?? DOCK_DEFAULT_POSITION;
  AppState.isControlsDockAutoHideInFullscreenEnabled =
    items.isControlsDockAutoHideInFullscreenEnabled ?? items.isUnisonAutoHideInFullscreenEnabled ?? true;
  AppState.isDockSourceEnabled = items.isDockSourceEnabled ?? true;
  AppState.isDockTranslateEnabled = items.isDockTranslateEnabled ?? true;
  AppState.isDockRomanizeEnabled = items.isDockRomanizeEnabled ?? true;
  AppState.isDockOffsetEnabled = items.isDockOffsetEnabled ?? true;
  AppState.isDockRefreshEnabled = items.isDockRefreshEnabled ?? false;
  AppState.isDockPictureInPictureEnabled = items.isDockPictureInPictureEnabled ?? true;
  AppState.dockControlsOrder = normalizeDockControlsOrder(items.dockControlsOrder);
  hideDockOnIdleInFullscreen();
}

function syncDock(): void {
  if (!AppState.isControlsDockEnabled) {
    unmountDock();
    return;
  }
  mountDock(AppState.controlsDockPosition);
  updateDockPosition(AppState.controlsDockPosition);
  if (AppState.currentUnisonData) {
    mountVotingSegment(AppState.currentUnisonData);
  }
}

const DOCK_IDLE_HIDDEN_CLASS = `${DOCK_CLASS}--idle-hidden`;

let dockIdle: ReturnType<typeof trackPointerIdle> | null = null;

// Re-shows the dock and restarts the idle timer, for non-mouse interactions (keyboard
// offset shortcuts) that should keep the dock visible in fullscreen.
export function wakeDockIdle(): void {
  dockIdle?.wake();
}

function setDockIdleHidden(hidden: boolean): void {
  for (const dock of Array.from(document.getElementsByClassName(DOCK_CLASS))) {
    dock.classList.toggle(DOCK_IDLE_HIDDEN_CLASS, hidden);
  }
}

function hideDockOnIdleInFullscreen(): void {
  dockIdle?.stop();
  dockIdle = null;
  setDockIdleHidden(false);
  if (!AppState.isControlsDockAutoHideInFullscreenEnabled) return;

  let visible = true;
  dockIdle = trackPointerIdle(
    () => {
      if (!visible) setDockIdleHidden(false);
      visible = true;
    },
    defer => {
      if (!document.getElementById("layout")?.hasAttribute("player-fullscreened")) return;
      if (document.getElementsByClassName(`${DOCK_CLASS}__inner--expanded`)[0]) {
        defer();
        return;
      }
      setDockIdleHidden(true);
      visible = false;
    }
  );
}
