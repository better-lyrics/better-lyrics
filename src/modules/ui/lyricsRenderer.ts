import {
  canvasFor,
  createLyricsRenderer,
  injectRomanization as injectRendererRomanization,
  injectTranslation as injectRendererTranslation,
  isLoaded,
  type LineData,
  type LyricPart,
  type LyricsRenderer,
  type LyricsRendererOptions,
  loadSync,
  ownsLine,
  resetPlaybackClock as resetRendererPlaybackClock,
  resumeAllAutoscroll as resumeRendererAutoscroll,
  snapshotCanvas,
} from "@braccato/core";
import { fullscreen, resolveSettings, sourceSync, type ThemeState } from "@core/lyricsTheme/state";
import { parseThemeConfig, setThemeSettings } from "@braccato/core/themeSettings";
import {
  ERROR_CLASS,
  LYRICS_CLASS,
  RENDERER_UNAVAILABLE_CLASS,
  RENDERER_UNAVAILABLE_HINT_CLASS,
  RENDERER_UNAVAILABLE_LOG,
  RENDERER_WASM_LOAD_FAILED_LOG,
} from "@constants";
import { getBrowserVendor } from "@core/browser";
import { t } from "@core/i18n";
import { logCore } from "@core/logger";

// -- Loading the renderer --------------------------

let wasmDataUrl: string | null = null;
let loadFailed = false;

/** Synchronous initialization for Firefox's page-world bridge. */
export function provideRendererWasm(dataUrl: string): void {
  wasmDataUrl ??= dataUrl;
  ensureLoaded();
}

function decodeDataUrl(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function ensureLoaded(): boolean {
  if (isLoaded()) return true;
  if (wasmDataUrl === null || loadFailed) return false;
  try {
    loadSync(decodeDataUrl(wasmDataUrl));
    return true;
  } catch (error) {
    // A policy that forbids WebAssembly.
    loadFailed = true;
    logCore(RENDERER_WASM_LOAD_FAILED_LOG, error);
    return false;
  }
}

// -- Browsers it cannot draw in --------------------------

function hardwareAccelerationHint(): string {
  switch (getBrowserVendor()) {
    case "firefox":
      return t("lyrics_rendererUnavailableHintFirefox");
    case "edge":
      return t("lyrics_rendererUnavailableHintEdge");
    default:
      return t("lyrics_rendererUnavailableHintChromium");
  }
}

/** Shown when WebGPU is unavailable or the browser cannot provide a device. */
function createUnavailableView(doc: Document, mount?: HTMLElement): LyricsRenderer {
  let container: HTMLElement | null = null;
  return {
    setLyrics(_lyrics, lyricsOptions) {
      mount = lyricsOptions?.mount ?? mount;
      if (!mount) return;
      container?.remove();
      container = doc.createElement("div");
      container.className = LYRICS_CLASS;
      const message = doc.createElement("div");
      message.className = `${ERROR_CLASS} ${RENDERER_UNAVAILABLE_CLASS}`;
      message.textContent = t("lyrics_rendererUnavailable");
      const hint = doc.createElement("p");
      hint.className = RENDERER_UNAVAILABLE_HINT_CLASS;
      hint.textContent = hardwareAccelerationHint();
      container.replaceChildren(message, hint);
      mount.replaceChildren(container);
    },
    setLanguage() {},
    setTheme: () => false,
    tick: () => "ok",
    relayout() {},
    clear() {
      container?.remove();
      container = null;
    },
    destroy() {
      container?.remove();
      container = null;
    },
    noteUserScroll() {},
    noteVisibilityChange() {},
    resumeAutoscroll() {},
    clearOnScreenLyrics: () => false,
    scheduleLyricPositionUpdate() {},
    retickFromPlaybackClock: () => "ok",
    get container() {
      return container;
    },
    lines: [],
    syncType: "none",
    renderer: null,
  };
}

const fullscreenViews = new Set<() => void>();

export function refreshThemeFullscreen() {
  for (const update of fullscreenViews) update();
}

// -- The view --------------------------

/**
 * A lyrics view drawn by Braccato, with a message when WebGPU is unavailable.
 *
 * The renderer's `lines` are records over its own song: they carry what this extension reads and
 * writes (`lyricElement`, `time`, `duration`, `parts`), which is why they are handed out as
 * `LineData`.
 */
export function createLyricsView(options: LyricsRendererOptions): LyricsRenderer {
  let active: LyricsRenderer | null = null;
  let themeCss = "";
  let applied: string | null = null;
  let scoped = false;
  let scopesPlayback = false;
  let scopesSync = false;
  const state: ThemeState = { sync: "none", playing: false, fullscreen: false };

  function updateSettings() {
    const css = scoped ? resolveSettings(themeCss, state) : themeCss;
    if (applied === css) return false;
    const changed = active?.setTheme(css) ?? false;
    applied = css;
    return changed;
  }

  function updateAttributes() {
    const container = active?.container;
    if (!container) return;
    let changed = false;
    const playing = scopesPlayback && state.playing;
    if (container.hasAttribute("data-lyrics-playing") !== playing) {
      container.toggleAttribute("data-lyrics-playing", playing);
      changed = true;
    }
    const sync = scopesSync ? state.sync : undefined;
    if (container.dataset.lyricsSourceSync !== sync) {
      if (sync === undefined) delete container.dataset.lyricsSourceSync;
      else container.dataset.lyricsSourceSync = sync;
      changed = true;
    }
    if (changed) active?.relayout();
  }

  function playback(playing: boolean) {
    if (state.playing === playing) return;
    state.playing = playing;
    if (scoped) updateSettings();
    if (scopesPlayback) updateAttributes();
  }

  function refreshFullscreen() {
    const next = fullscreen(options.document);
    if (next === state.fullscreen) return;
    state.fullscreen = next;
    if (scoped) updateSettings();
    active?.relayout();
  }

  function current(): LyricsRenderer {
    if (active !== null) return active;
    if (ensureLoaded() && options.window.navigator.gpu) {
      active = createLyricsRenderer(options);
    } else {
      logCore(RENDERER_UNAVAILABLE_LOG);
      active = createUnavailableView(options.document, options.mount);
    }
    if (applied !== null) active.setTheme(applied);
    return active;
  }

  let mount = options.mount;

  function onRendererError(event: Event) {
    const detail = (event as CustomEvent).detail;
    if (event.target !== mount || detail?.phase !== "gpu") return;
    // Adapter and device requests finish asynchronously. Let the renderer
    // return from its frame callback before freeing its Wasm closures.
    const failed = active?.renderer;
    const failedMount = mount;
    queueMicrotask(() => {
      if (!failed || active?.renderer !== failed || failedMount !== mount) return;
      logCore(RENDERER_UNAVAILABLE_LOG, detail.error);
      const attached = active.container !== null;
      mount?.removeEventListener("braccato:error", onRendererError);
      active.destroy();
      active = createUnavailableView(options.document, mount);
      if (attached) active.setLyrics([]);
    });
  }

  return {
    setLyrics(lyrics, lyricsOptions) {
      state.sync = sourceSync(lyrics);
      if (scoped) {
        state.fullscreen = fullscreen(options.document);
        updateSettings();
      }
      const view = current();
      const next = lyricsOptions?.mount ?? mount;
      if (mount !== next) mount?.removeEventListener("braccato:error", onRendererError);
      mount = next;
      view.setLyrics(lyrics, lyricsOptions);
      if (view.renderer) mount?.addEventListener("braccato:error", onRendererError);
      if (scopesPlayback || scopesSync) updateAttributes();
    },
    setTheme(css) {
      themeCss = css;
      scoped = css.includes("/* @lyrics-if ");
      scopesPlayback = css.includes("[data-lyrics-playing]");
      scopesSync = css.includes("[data-lyrics-source-sync");
      if (scoped || css.includes("[player-fullscreened]")) {
        state.fullscreen = fullscreen(options.document);
        fullscreenViews.add(refreshFullscreen);
      } else {
        fullscreenViews.delete(refreshFullscreen);
      }
      updateAttributes();
      const changed = updateSettings();
      return setThemeSettings(parseThemeConfig(css)) || changed;
    },
    setLanguage: language => active?.setLanguage(language),
    tick(currentTimeS, tickOptions) {
      playback(tickOptions.isPlaying);
      return active?.tick(currentTimeS, tickOptions) ?? "lyrics-missing";
    },
    relayout: measureLines => active?.relayout(measureLines),
    clear() {
      state.sync = "none";
      active?.clear();
    },
    destroy() {
      fullscreenViews.delete(refreshFullscreen);
      mount?.removeEventListener("braccato:error", onRendererError);
      active?.destroy();
    },
    noteUserScroll: () => active?.noteUserScroll(),
    noteVisibilityChange: () => active?.noteVisibilityChange(),
    resumeAutoscroll: () => active?.resumeAutoscroll(),
    clearOnScreenLyrics: () => active?.clearOnScreenLyrics() ?? false,
    scheduleLyricPositionUpdate: (isTicking, retick) => active?.scheduleLyricPositionUpdate(isTicking, retick),
    retickFromPlaybackClock: buildOptions =>
      active?.retickFromPlaybackClock((time, playing) => {
        playback(playing);
        return buildOptions(time, playing);
      }) ?? "lyrics-missing",
    get container() {
      return active?.container ?? null;
    },
    get lines() {
      return active?.lines ?? [];
    },
    get syncType() {
      return active?.syncType ?? "none";
    },
    get renderer() {
      return active?.renderer ?? null;
    },
  };
}

// -- Song-wide operations --------------------------

export function resetPlaybackClock(): void {
  if (isLoaded()) resetRendererPlaybackClock();
}

export function resumeAllAutoscroll(): void {
  if (isLoaded()) resumeRendererAutoscroll();
}

// -- Decorations --------------------------

export function injectTranslation(doc: Document, lyricElement: HTMLElement, text: string, language?: string | null) {
  if (isLoaded() && ownsLine(lyricElement)) injectRendererTranslation(doc, lyricElement, text, language);
}

export function injectRomanization(
  doc: Document,
  lyricElement: HTMLElement,
  lineData: LineData,
  text: string,
  timedRomanization: LyricPart[] | null = null
) {
  if (isLoaded() && ownsLine(lyricElement)) {
    injectRendererRomanization(doc, lyricElement, lineData, text, timedRomanization);
  }
}

// -- What a view shows --------------------------

/** The canvas a view draws `container`'s lines on, or null where it draws none. */
export function rendererCanvas(container: HTMLElement): HTMLCanvasElement | null {
  return isLoaded() ? canvasFor(container) : null;
}

/**
 * Copies what the views inside `source` show onto the matching canvases of `clone`, a deep clone of
 * it: a WebGPU canvas clones blank.
 */
export function copyRendererCanvases(source: HTMLElement, clone: HTMLElement): void {
  if (!isLoaded()) return;
  const originals = source.querySelectorAll("canvas");
  const copies = clone.querySelectorAll("canvas");
  originals.forEach((canvas, index) => {
    const snapshot = snapshotCanvas(canvas);
    if (snapshot) copies[index]?.replaceWith(snapshot);
  });
}
