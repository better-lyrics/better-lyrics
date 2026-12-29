import type { PlaybackTheme, Rule } from "@core/lyricsTheme/program";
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
  removeRomanization,
  removeTranslation,
  resetPlaybackClock as resetRendererPlaybackClock,
  resumeAllAutoscroll as resumeRendererAutoscroll,
  snapshotCanvas,
} from "@braccato/core";
import {
  fullscreen,
  matchedViewport,
  viewportQueries,
  resolveSettings,
  sourceSync,
  type ThemeState,
} from "@core/lyricsTheme/state";
import { setThemeSettings } from "@braccato/core/themeSettings";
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
import { canFadePanel, markPanelFade, withPanelFade } from "@modules/ui/panelFade";
import { requestPageFont } from "@modules/ui/pictureInPicture/bridge";
import { STAGE_MIN_FONT_PX } from "@modules/ui/pictureInPicture/stageTextScale";
import { decodeBase64 } from "@modules/ui/lyricFont";
import { rendererFonts } from "@modules/ui/rendererWasm";
import { logCore } from "@core/logger";

// -- Loading the renderer --------------------------

let wasmDataUrl: string | null = null;
let loadFailed = false;
let fontBase: string | undefined;

export function provideRendererWasm(dataUrl: string, stylesheetUrl: string): void {
  if (!fontBase && /^(chrome|moz)-extension:\/\//.test(stylesheetUrl))
    fontBase = new URL("/fonts/", stylesheetUrl).href;
  wasmDataUrl ??= dataUrl;
  ensureLoaded();
}

function ensureLoaded(): boolean {
  if (isLoaded()) return true;
  if (wasmDataUrl === null || loadFailed) return false;
  try {
    const initialize: (bytes: Uint8Array, fonts?: ReturnType<typeof rendererFonts>, webglModule?: string) => void =
      loadSync;
    initialize(
      decodeBase64(wasmDataUrl.slice(wasmDataUrl.indexOf(",") + 1)),
      fontBase ? rendererFonts(fontBase, async id => decodeBase64(await requestPageFont(id))) : undefined,
      fontBase && new URL("/wasm/braccato_gl.js", fontBase).href
    );
    return true;
  } catch (error) {
    loadFailed = true;
    logCore(RENDERER_WASM_LOAD_FAILED_LOG, error);
    return false;
  }
}

// -- Browsers it cannot draw in --------------------------

function hardwareAccelerationHint(): string {
  switch (getBrowserVendor()) {
    case "firefox":
      return t("lyrics_accelerationOffHintFirefox");
    case "edge":
      return t("lyrics_accelerationOffHintEdge");
    default:
      return t("lyrics_accelerationOffHintChromium");
  }
}

type View = Omit<LyricsRenderer, "noteVisibilityChange" | "resumeAutoscroll">;
function createUnavailableView(doc: Document, mount?: HTMLElement): View {
  let container: HTMLElement | null = null;
  function clear() {
    container?.remove();
    container = null;
  }
  return {
    prepareLyrics: () => () => {},
    setLyrics(_lyrics, lyricsOptions) {
      mount = lyricsOptions?.mount ?? mount;
      if (!mount) return;
      container?.remove();
      container = doc.createElement("div");
      container.className = LYRICS_CLASS;
      const message = doc.createElement("div");
      message.className = `${ERROR_CLASS} ${RENDERER_UNAVAILABLE_CLASS}`;
      message.textContent = t("lyrics_accelerationOff");
      const hints = [hardwareAccelerationHint(), t("lyrics_accelerationOffAlreadyOn")].map(text => {
        const hint = doc.createElement("p");
        hint.className = RENDERER_UNAVAILABLE_HINT_CLASS;
        hint.textContent = text;
        return hint;
      });
      container.replaceChildren(message, ...hints);
      mount.replaceChildren(container);
    },
    setLanguage() {},
    setTheme: () => false,
    tick: () => "ok",
    relayout() {},
    clear,
    destroy: clear,
    noteUserScroll() {},
    covers: () => true,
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

/** The renderer sets this on the container. */
const WAITING_FOR_FONTS = "data-waiting-for-fonts";

const webglViews = new Set<View>();
const compatibilityListeners = new Set<(active: boolean) => void>();

export function observeRendererCompatibility(listener: (active: boolean) => void) {
  compatibilityListeners.add(listener);
  listener(webglViews.size > 0);
  return () => compatibilityListeners.delete(listener);
}

function updateCompatibility(view: View, enabled: boolean) {
  const previous = webglViews.size > 0;
  if (enabled) webglViews.add(view);
  else webglViews.delete(view);
  const current = webglViews.size > 0;
  if (previous !== current) {
    for (const listener of compatibilityListeners) listener(current);
  }
}

const fullscreenViews = new Set<() => void>();

export function refreshThemeFullscreen() {
  for (const update of fullscreenViews) update();
}

// -- The view --------------------------

/** What `1rem` is in a window: YouTube Music sets 10px on its page, and a lyrics window keeps 16px. */
export function rootFontPx(win: Window): number {
  return Number.parseFloat(win.getComputedStyle(win.document.documentElement).fontSize) || 16;
}

/** Defaults ahead of the theme's rules. Only its `pip` and `stage` blocks change them, not its panel's values. */
const HOST_RULES = {
  // The short window would scroll the sung line out of view if the next one led.
  pip: hostRule({ "--blyrics-pip-scroll-timing-offset": "0s" }),
  stage: hostRule({
    "--blyrics-stage-credits-font-size": "0.58em",
    "--blyrics-stage-credits-opacity": "1",
  }),
};

function hostRule(values: Rule["values"]): Rule {
  return { conditions: [], values, settings: {}, keyframes: {} };
}

interface ViewOptions extends LyricsRendererOptions {
  /** Fades the lyrics out towards the edges of YouTube Music's side panel. */
  panelFade?: boolean;
  pip?: boolean;
  stageScale?: () => number;
  creditsLabel?: string;
  onUnavailable?: () => void;
}

export function createLyricsView(options: ViewOptions): Omit<View, "setTheme"> & {
  applyProgram(theme: PlaybackTheme): boolean;
  /** Whether lyrics may show in `area` of the window, now or before a running scroll ends. */
  covers(area: DOMRectReadOnly): boolean;
} {
  let active: View | null = null;
  let theme: PlaybackTheme | undefined;
  /** The theme's rules with the panel's fade, where that is for the renderer to draw. */
  let fadingRules: Rule[] | null = null;
  let applied = "";
  let scoped = false;
  let scopesPlayback = false;
  let scopesSync = false;
  let scopesFullscreen = false;
  let queries = new Map<string, MediaQueryList>();
  const state: ThemeState = { sync: "none", playing: false, fullscreen: false };

  function updateSettings(): boolean {
    if (!theme) return false;
    const stage = options.layout === "stage";
    const mode: "pip-stage" | "pip" | "stage" | "scroll" = options.pip
      ? stage
        ? "pip-stage"
        : "pip"
      : stage
        ? "stage"
        : "scroll";
    const hostDefaults = stage ? HOST_RULES.stage : options.pip ? HOST_RULES.pip : null;
    const scale = options.stageScale?.() ?? 1;
    const root = options.pip && options.window ? rootFontPx(options.window) : 10;
    const themeRules = (canFadePanel(mount) && fadingRules) || theme.rules;
    const key = [
      themeRules === fadingRules,
      scopesSync && state.sync,
      scopesPlayback && state.playing,
      state.fullscreen,
      root,
      scale,
      state.viewport?.join(" "),
    ].join("/");
    if (applied === key) return false;
    if (active) {
      const inputData = {
        rules: hostDefaults ? [hostDefaults, ...themeRules] : themeRules,
        viewport: state.viewport ?? [],
        values: {
          ...theme.albumColors,
          ...(options.creditsLabel && { "--blyrics-credits-label": options.creditsLabel }),
        },
        sync: state.sync,
        playing: state.playing,
        host: {
          mode,
          root,
          fullscreen: state.fullscreen,
          stage_scale: scale,
          stage_min_font: STAGE_MIN_FONT_PX,
          stylized: theme.stylized ?? true,
        },
      } as const;
      const apply: (css: string, input: typeof inputData) => boolean = active.setTheme.bind(active);
      apply(theme.css, inputData);
      applied = key;
      markFade();
    }
    return setThemeSettings(resolveSettings(theme.rules, state));
  }

  /** Lyrics whose fonts are missing are plain text, which the renderer doesn't draw. */
  let fontWait: MutationObserver | undefined;

  function markFade() {
    if (!options.panelFade || !mount) return;
    const isDrawn = !!active?.renderer && !!active.container && !active.container.hasAttribute(WAITING_FOR_FONTS);
    markPanelFade(mount, isDrawn && !!fadingRules && canFadePanel(mount));
  }

  function followFonts() {
    fontWait?.disconnect();
    if (!options.panelFade || !active?.container) return;
    fontWait ??= new MutationObserver(markFade);
    fontWait.observe(active.container, { attributeFilter: [WAITING_FOR_FONTS] });
  }

  function refreshViewport() {
    state.viewport = matchedViewport(queries);
    updateAttributes();
    updateSettings();
  }

  function clearQueries() {
    for (const query of queries.values()) query.removeEventListener("change", refreshViewport);
    queries.clear();
  }

  function applyProgram(next: PlaybackTheme) {
    clearQueries();
    fadingRules = options.panelFade ? withPanelFade(next) : null;
    queries = viewportQueries(fadingRules ?? next.rules, options.window);
    for (const query of queries.values()) query.addEventListener("change", refreshViewport);
    state.viewport = matchedViewport(queries);
    theme = next;
    applied = "";
    const terms = new Set(next.rules.flatMap(rule => rule.conditions));
    scopesPlayback = terms.has("playing") || terms.has("paused");
    scopesSync = terms.has("richsync") || terms.has("synced") || terms.has("none");
    scopesFullscreen = terms.has("fullscreen") || terms.has("windowed");
    scoped = terms.size > 0;
    state.fullscreen = fullscreen(options.document);
    fullscreenViews.add(refreshFullscreen);
    updateAttributes();
    return updateSettings();
  }

  function clearAttributes() {
    if (!mount) return;
    delete mount.dataset.lyricsSourceSync;
    delete mount.dataset.lyricsPlaying;
    delete mount.dataset.lyricsFullscreen;
    delete mount.dataset.lyricsHdr;
    delete mount.dataset.lyricsStage;
    delete mount.dataset.lyricsViewport;
    delete mount.dataset.panelFade;
  }

  function updateAttributes() {
    if (!mount || !active?.container) return;
    mount.toggleAttribute("data-lyrics-playing", scopesPlayback && state.playing);
    mount.toggleAttribute("data-lyrics-fullscreen", scopesFullscreen && state.fullscreen);
    mount.toggleAttribute("data-lyrics-hdr", !!state.hdr);
    mount.toggleAttribute("data-lyrics-stage", options.layout === "stage");
    if (state.viewport?.length) mount.dataset.lyricsViewport = state.viewport.join(" ");
    else delete mount.dataset.lyricsViewport;
    if (!scopesSync) delete mount.dataset.lyricsSourceSync;
    else if (mount.dataset.lyricsSourceSync !== state.sync) mount.dataset.lyricsSourceSync = state.sync;
  }

  function playback(playing: boolean) {
    if (state.playing === playing) return;
    state.playing = playing;
    if (scopesPlayback) updateAttributes();
    if (scoped) updateSettings();
    if (scopesPlayback) active?.relayout();
  }

  function refreshFullscreen() {
    const next = fullscreen(options.document);
    if (next === state.fullscreen) return;
    state.fullscreen = next;
    updateAttributes();
    updateSettings();
    active?.relayout();
  }

  function current(): View {
    if (active !== null) return active;
    if (ensureLoaded()) {
      active = createLyricsRenderer(options);
    } else {
      logCore(RENDERER_UNAVAILABLE_LOG);
      active = createUnavailableView(options.document, options.mount);
      options.onUnavailable?.();
    }
    updateSettings();
    return active;
  }

  let mount = options.mount;

  function onDynamicRange(event: Event) {
    state.hdr = (event as CustomEvent<{ hdr: boolean }>).detail.hdr;
    updateAttributes();
    markFade();
    if (theme) setThemeSettings(resolveSettings(theme.rules, state));
  }

  function onBackend() {
    if (!active) return;
    const renderer = active.renderer;
    updateCompatibility(active, !!renderer && "backend" in renderer && renderer.backend === "webgl2");
  }

  function detachRenderer() {
    fontWait?.disconnect();
    mount?.removeEventListener("braccato:error", onRendererError);
    mount?.removeEventListener("braccato:backend", onBackend);
    mount?.removeEventListener("braccato:dynamic-range", onDynamicRange);
  }

  function onRendererError(event: Event) {
    const detail = (event as CustomEvent).detail;
    if (event.target !== mount || detail?.phase !== "gpu") return;
    const failed = active?.renderer;
    const failedMount = mount;
    queueMicrotask(() => {
      if (!failed || active?.renderer !== failed || failedMount !== mount) return;
      logCore(RENDERER_UNAVAILABLE_LOG, detail.error);
      const attached = active.container !== null;
      detachRenderer();
      updateCompatibility(active, false);
      active.destroy();
      active = createUnavailableView(options.document, mount);
      if (attached) active.setLyrics([]);
      markFade();
      options.onUnavailable?.();
    });
  }

  return {
    prepareLyrics(lyrics, language) {
      return current().prepareLyrics(lyrics, language);
    },
    setLyrics(lyrics, lyricsOptions) {
      state.sync = sourceSync(lyrics);
      if (scoped) state.fullscreen = fullscreen(options.document);
      const next = lyricsOptions?.mount ?? mount;
      if (mount !== next) {
        clearAttributes();
        detachRenderer();
      }
      mount = next;
      // Before the lines are built: a change afterwards would replace those handed out below.
      updateSettings();
      const view = current();
      view.setLyrics(lyrics, lyricsOptions);
      // A swap retains decorations on matching rows. Reconcile them with the new
      // provider and language settings before the next frame, including toggles off.
      const clearTranslations = view.container && translated.delete(view.container);
      const clearRomanizations = view.container && romanized.delete(view.container);
      if (clearTranslations || clearRomanizations) {
        for (const { lyricElement } of view.lines) {
          if (clearTranslations) removeTranslation(lyricElement);
          if (clearRomanizations) removeRomanization(lyricElement);
        }
      }
      if (view.renderer) {
        mount?.addEventListener("braccato:error", onRendererError);
        mount?.addEventListener("braccato:backend", onBackend);
        mount?.addEventListener("braccato:dynamic-range", onDynamicRange);
      }
      updateAttributes();
      followFonts();
      markFade();
    },
    applyProgram,
    setLanguage: language => active?.setLanguage(language),
    tick(currentTimeS, tickOptions) {
      playback(tickOptions.isPlaying);
      return active?.tick(currentTimeS, tickOptions) ?? "lyrics-missing";
    },
    relayout: measureLines => {
      if (options.stageScale) updateSettings();
      active?.relayout(measureLines);
    },
    clear() {
      state.sync = "none";
      clearAttributes();
      active?.clear();
    },
    destroy() {
      clearQueries();
      fullscreenViews.delete(refreshFullscreen);
      clearAttributes();
      detachRenderer();
      if (active) updateCompatibility(active, false);
      active?.destroy();
    },
    noteUserScroll: () => active?.noteUserScroll(),
    covers: area => active?.covers(area) ?? true,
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

// A theme refresh can replace every row while keeping the container and its decorations.
const translated = new WeakSet<HTMLElement>();
const romanized = new WeakSet<HTMLElement>();

export function injectTranslation(doc: Document, lyricElement: HTMLElement, text: string, language?: string | null) {
  if (isLoaded() && ownsLine(lyricElement)) {
    if (lyricElement.parentElement) translated.add(lyricElement.parentElement);
    injectRendererTranslation(doc, lyricElement, text, language);
  }
}

export function injectRomanization(
  doc: Document,
  lyricElement: HTMLElement,
  lineData: LineData,
  text: string,
  timedRomanization: LyricPart[] | null = null
) {
  if (isLoaded() && ownsLine(lyricElement)) {
    if (lyricElement.parentElement) romanized.add(lyricElement.parentElement);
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
