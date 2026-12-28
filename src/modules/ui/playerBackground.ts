import { isLoaded, load } from "@braccato/core";
import {
  ANIMATED_ART_ID,
  PLAYER_BACKGROUND_SYNC_INTERVAL_MS,
  PLAYER_PAGE_ID,
  PLAYER_UI_STATE_ATTRIBUTE,
} from "@constants";
import { loadReadable } from "@core/browser";
import { logCore } from "@core/logger";
import { getSyncStorage } from "@core/storage";
import { getPlayerVideo, isAdPlaying, isVideoModeShown } from "@modules/ui/playerControls/playerBarControls";
import {
  backgroundTheme,
  mergeBackground,
  readBackgroundValues,
  type BackgroundValues,
} from "@core/backgroundSettings";
import { updateArtworkVisibility } from "@modules/ui/animatedArtwork";
import { backgroundBeat, type Beat } from "@modules/ui/backgroundBeat";
import { playbackTheme, type PlaybackTheme } from "@core/lyricsTheme/program";
import { isPlayerPageClosed } from "@modules/ui/lyricsHostState";
import { getThemeArtwork } from "@modules/ui/mediaColors";

declare const __BL_WEBGL_BACKGROUND__: boolean;

type Background = {
  setSource(source: HTMLVideoElement | HTMLImageElement | null, playback?: HTMLVideoElement | null): void;
  setOverrides(overrides: BackgroundValues): void;
  destroy(): void;
};
type Acquire = (canvas: HTMLCanvasElement) => Promise<unknown>;
type Module = {
  createBackground(
    acquire: Acquire,
    canvas: HTMLCanvasElement,
    options: {
      hdr: boolean;
      render: boolean;
      batch: boolean;
      palette: boolean;
      overrides: BackgroundValues;
      beat?: (now: number) => Beat;
      onError(error: unknown): void;
    }
  ): Promise<Background>;
};

type WebGLModule = {
  createWebGLBackground(canvas: HTMLCanvasElement, options: Parameters<Module["createBackground"]>[2]): Background;
};

let onTheme: ((theme: PlaybackTheme) => void) | undefined;

export function applyBackgroundTheme(theme: PlaybackTheme) {
  onTheme?.(theme);
}

// Mirror the player's slide without reading layout and changing styles on every frame.
function followPlayerSlide(layout: HTMLElement) {
  let clip: Animation | undefined;
  const follow = () => {
    clip?.cancel();
    const player = document.getElementById(PLAYER_PAGE_ID);
    const content = layout.querySelector<HTMLElement>(":scope > #content");
    if (!player || !content) return;
    const slide = player.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === "transform");
    if (!(slide?.effect instanceof KeyframeEffect)) return;

    // YouTube Music scrolls either the document or #content. The inset can be negative
    // when the shelves extend below their container. Reversals have their own start and duration.
    // The nav bar turns transparent as the player opens. Keep scrolled items below it.
    const rect = content.getBoundingClientRect();
    const playerTop = player.offsetTop;
    const top = Math.max(0, playerTop - rect.top);
    const bottom = rect.bottom - playerTop;
    const keyframes = slide.effect.getKeyframes();
    // DOMMatrix can only resolve absolute translations, not a theme's percentage offsets.
    if (keyframes.some(frame => String(frame.transform).includes("%"))) return;
    const frames = keyframes.map(({ transform, easing }) => {
      const y = transform && transform !== "none" ? new DOMMatrixReadOnly(String(transform)).m42 : 0;
      return { clipPath: `inset(${top}px 0 ${bottom - y}px)`, easing };
    });
    const mask = content.animate(frames, slide.effect.getTiming());
    if (slide.startTime !== null) mask.startTime = slide.startTime;
    clip = mask;
    const clear = () => {
      mask.cancel();
      if (clip === mask) clip = undefined;
    };
    void slide.finished.then(clear, clear);
  };
  const observer = new MutationObserver(follow);
  follow();
  observer.observe(layout, { attributes: true, attributeFilter: ["player-page-open"] });
  return () => {
    observer.disconnect();
    clip?.cancel();
  };
}

function mountBackground(host: HTMLElement, canvas: HTMLCanvasElement) {
  // The layer below stays until the canvas has faded in over it.
  const syncOpacity = () =>
    host.toggleAttribute(
      "blyrics-background-opaque",
      canvas.hasAttribute("data-opaque") && getComputedStyle(canvas).opacity === "1"
    );
  const observer = new MutationObserver(syncOpacity);
  const browse = canvas.hasAttribute("data-browse");
  host.toggleAttribute("blyrics-browse-background", browse);
  host.prepend(canvas);
  const stopSlide = browse ? followPlayerSlide(host) : undefined;
  if (browse) updateArtworkVisibility();
  observer.observe(canvas, { attributes: true, attributeFilter: ["data-opaque"] });
  canvas.addEventListener("transitionend", syncOpacity);
  syncOpacity();
  return () => {
    observer.disconnect();
    stopSlide?.();
    host.removeAttribute("blyrics-background-opaque");
    host.removeAttribute("blyrics-browse-background");
    canvas.remove();
    if (browse) updateArtworkVisibility();
  };
}

/** These change where the canvas goes or what it is made of. Everything else applies to the one there is. */
const NEEDS_NEW_CANVAS = ["showOnBrowsePages", "videoSampleWidth", "videoSampleHeight"];
/** An animated cover goes away before the next song's artwork is known. */
const COVER_GRACE_MS = 1500;
const preferences = ["isGpuBackgroundEnabled", "isGpuBackgroundHdrEnabled", "backgroundSettings"];
export function watchPlayerBackground(rendererReady: Promise<void>) {
  const acquire = (load as typeof load & { acquireBackground?: Acquire }).acquireBackground;
  let webgl = !acquire || !navigator.gpu;
  if (webgl && !__BL_WEBGL_BACKGROUND__) return () => {};
  let version = 0;
  let configuration = 0;
  let timer: number | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let unmount: (() => void) | undefined;
  let backdrop: Background | undefined;
  let videoPalette: Background | undefined;
  let image: HTMLImageElement | undefined;
  let coverImage: HTMLImageElement | undefined;
  let url: string | undefined;
  let retries = 0;
  let disposed = false;
  let pending = false;
  let hdr = false;
  let enabled = false;
  let wantsPalette = false;
  let palette = false;
  let drawing = false;
  let overrides: BackgroundValues = {};
  let themeValues: BackgroundValues = {};
  const beat = backgroundBeat();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let previousTheme = "";
  const pip = new MutationObserver(visibility);
  const page = new MutationObserver(() => void sync());
  let watchedPage: HTMLElement | null = null;
  /** Stands in for the player while nobody can see the background, which then holds its last frame. */
  const halted = document.createElement("video");
  let held = false;
  let cover: HTMLVideoElement | undefined;
  let coverSeen = Number.NEGATIVE_INFINITY;
  function visibleDocument() {
    if (!document.hidden) return document;
    if (!palette || !document.documentElement.hasAttribute("blyrics-pip-visible")) return;
    return (window as Window & { documentPictureInPicture?: { window?: Window } }).documentPictureInPicture?.window
      ?.document;
  }
  function release() {
    version++;
    pending = false;
    beat.connect(null, 0);
    videoPalette?.destroy();
    videoPalette = undefined;
    backdrop?.destroy();
    backdrop = undefined;
    unmount?.();
    unmount = undefined;
    canvas = undefined;
    image = undefined;
    url = undefined;
  }
  function visibility() {
    window.clearInterval(timer);
    timer = undefined;
    if (document.hidden) beat.connect(null, 0);
    if (!visibleDocument()) {
      if (pending || (canvas && canvas.ownerDocument !== document)) release();
      return;
    }
    timer = window.setInterval(sync, PLAYER_BACKGROUND_SYNC_INTERVAL_MS);
    void sync();
  }
  function stop() {
    pip.disconnect();
    page.disconnect();
    watchedPage = null;
    document.removeEventListener("visibilitychange", visibility);
    window.clearInterval(timer);
    timer = undefined;
    release();
  }
  function fail(error: unknown) {
    logCore("GPU background unavailable", error);
    release();
    if (!webgl && __BL_WEBGL_BACKGROUND__) {
      // A canvas that has acquired a WebGPU context cannot switch to WebGL2.
      // Recreate it and leave live video colors to the shared WebGPU device.
      webgl = true;
      void configure();
    } else if (++retries > 1) stop();
  }
  function animatedCover() {
    if (overrides.videoEnabled === false || document.hidden) return;
    const next = document.getElementById(ANIMATED_ART_ID) as HTMLVideoElement | null;
    if (!next?.hasAttribute("data-ready")) return;
    // It has no frame for a moment when it loops or makes way for a larger one. Stay with it.
    if (next.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) cover = next;
    return cover?.isConnected ? cover : undefined;
  }
  function unseen() {
    return (
      !canvas?.hasAttribute("data-browse") &&
      isPlayerPageClosed(watchedPage) &&
      !watchedPage?.checkVisibility({ visibilityProperty: true }) &&
      !(palette && document.documentElement.hasAttribute("blyrics-pip-visible"))
    );
  }
  function updateSource() {
    if (!backdrop) return;
    const player = getPlayerVideo(document);
    const movie = isVideoModeShown(document) ? player : null;
    const video = drawing && overrides.videoEnabled === false ? null : movie;
    held = unseen();
    const playback = held ? halted : player;

    const animated = video ? undefined : animatedCover();
    const listen =
      drawing &&
      !held &&
      !document.hidden &&
      !reduced.matches &&
      overrides.audioResponsive &&
      (!(video || animated) || overrides.videoAudioResponsive !== false);
    beat.connect(
      listen && player && !player.paused && !player.ended && player.readyState >= 2 ? player : null,
      Number(overrides.audioBeatThreshold ?? 0.75)
    );

    if (video || videoPalette) {
      (videoPalette ?? backdrop).setSource(movie, playback);
      if (video) return;
    }
    if (animated) {
      coverSeen = performance.now();
      backdrop.setSource(animated, playback);
    }
    const next = getThemeArtwork();
    if (next !== url) {
      url = next;
      image = undefined;
      if (next) {
        const candidate = new Image();
        loadReadable(candidate, next);
        image = candidate;
      }
    }
    // Loaded by now for when the cover goes, but not shown for the song that is ending.
    const waiting = overrides.videoEnabled !== false && performance.now() - coverSeen < COVER_GRACE_MS;
    if (animated || (waiting && image === coverImage)) {
      if (animated) coverImage = image;
      return;
    }
    if (image?.complete && image.naturalWidth) backdrop.setSource(image, playback);
  }
  async function sync() {
    const owner = visibleDocument();
    if (pending || disposed || !owner) return;
    const playerPage = document.getElementById(PLAYER_PAGE_ID);
    if (playerPage !== watchedPage) {
      page.disconnect();
      watchedPage = playerPage;
      if (playerPage) page.observe(playerPage, { attributes: true, attributeFilter: [PLAYER_UI_STATE_ATTRIBUTE] });
    }
    // The player slides in and out. Its background must stay on the shared layout during the slide.
    const shared = overrides.showOnBrowsePages;
    const host = shared ? document.getElementById("layout") : playerPage;
    const render =
      enabled &&
      owner === document &&
      !!host &&
      !host.hidden &&
      !!host.getClientRects().length &&
      !document.getElementById("better-lyrics-kawarp-player") &&
      !(
        shared &&
        isPlayerPageClosed(playerPage) &&
        (document.getElementById("better-lyrics-kawarp-search") ||
          document.getElementById("better-lyrics-kawarp-homepage"))
      );
    const player = document.getElementById("movie_player")?.classList;
    if (
      (!render && !palette) ||
      isAdPlaying(document) ||
      player?.contains("ad-showing") ||
      player?.contains("ad-interrupting")
    ) {
      if (canvas) release();
      return;
    }
    // Only split the GPU jobs when lyrics follow a movie behind an artwork background.
    const separatePalette = render && palette && overrides.videoEnabled === false && isVideoModeShown(document);
    if (
      canvas &&
      (!!videoPalette !== separatePalette ||
        drawing !== render ||
        canvas.ownerDocument !== owner ||
        (render && canvas.parentElement !== host))
    )
      release();
    if (backdrop) {
      try {
        updateSource();
      } catch (error) {
        fail(error);
      }
      return;
    }
    if ((!webgl && !isLoaded()) || (!getThemeArtwork() && !isVideoModeShown(document) && !animatedCover())) return;
    const token = version;
    pending = true;
    const element = owner.createElement("canvas");
    element.id = "blyrics-gpu-background";
    element.setAttribute("aria-hidden", "true");
    describe(element);
    element.toggleAttribute("data-palette", palette);
    element.toggleAttribute("data-browse", render && !!shared);
    element.style.cssText = shared
      ? "position:fixed;pointer-events:none;z-index:-1;inset:0;width:100vw;height:100vh"
      : "position:absolute;pointer-events:none;z-index:-1;top:calc(-1 * var(--ytmusic-nav-bar-height,64px));left:-240px;width:calc(100% + 240px);height:calc(100% + var(--ytmusic-nav-bar-height,64px) + var(--ytmusic-player-bar-height,72px))";
    try {
      const module: WebGLModule | Module = webgl
        ? await import(/* webpackIgnore: true */ chrome.runtime.getURL("wasm/background-gl.js"))
        : await import(/* webpackIgnore: true */ chrome.runtime.getURL("wasm/background.js"));
      if (token !== version) return;
      const onError = (error: unknown) => {
        if (token === version) fail(error);
      };
      const options = {
        hdr,
        render,
        batch: render,
        palette: palette && !separatePalette,
        overrides,
        beat: beat.sample,
        onError,
      };
      const result =
        "createWebGLBackground" in module
          ? module.createWebGLBackground(element, options)
          : await module.createBackground(acquire!, element, options);
      if (token !== version) {
        result.destroy();
        return;
      }
      backdrop = result;
      if (separatePalette && "createBackground" in module && acquire) {
        const colors = await module.createBackground(acquire, element, {
          hdr: false,
          render: false,
          batch: false,
          palette: true,
          overrides,
          onError,
        });
        if (token !== version) {
          colors.destroy();
          return;
        }
        videoPalette = colors;
      }
      pending = false;
      canvas = element;
      drawing = render;
      if (render && host) {
        unmount = mountBackground(host, canvas);
        // Without a style before its first picture there would be nothing to fade in from.
        void getComputedStyle(canvas).opacity;
      }
      updateSource();
    } catch (error) {
      if (token === version) fail(error);
    }
  }
  function describe(element: HTMLCanvasElement) {
    element.toggleAttribute("data-animated-cover", overrides.videoEnabled !== false);
    element.toggleAttribute("data-even", !Object.keys(overrides).some(name => /(BlurPasses|Dithering)$/.test(name)));
  }
  async function configure() {
    const ticket = ++configuration;
    let token = version;
    try {
      const prefs = await getSyncStorage<Record<string, unknown>>(preferences);
      if (disposed || ticket !== configuration) return;
      const next = mergeBackground(themeValues, readBackgroundValues(prefs.backgroundSettings));
      const same =
        enabled === (prefs.isGpuBackgroundEnabled !== false) &&
        hdr === (prefs.isGpuBackgroundHdrEnabled === true) &&
        palette === (wantsPalette && !webgl) &&
        NEEDS_NEW_CANVAS.every(name => overrides[name] === next[name]);
      overrides = next;
      if (same && backdrop && canvas) {
        describe(canvas);
        updateArtworkVisibility();
        backdrop.setOverrides(overrides);
        videoPalette?.setOverrides(overrides);
        void sync();
        return;
      }
      stop();
      token = version;
      retries = 0;
      enabled = prefs.isGpuBackgroundEnabled !== false;
      palette = wantsPalette && !webgl;
      if (!enabled && !palette) return;
      await rendererReady;
      if (disposed || ticket !== configuration) return;
      hdr = prefs.isGpuBackgroundHdrEnabled === true;
      document.addEventListener("visibilitychange", visibility);
      if (palette)
        pip.observe(document.documentElement, { attributes: true, attributeFilter: ["blyrics-pip-visible"] });
      visibility();
    } catch (error) {
      if (ticket === configuration && token === version) fail(error);
    }
  }
  function changed(changes: Record<string, unknown>, area: string) {
    if (area === "sync" && preferences.some(key => key in changes)) void configure();
  }
  onTheme = theme => {
    const next = backgroundTheme(theme);
    const video = theme.rules.some(rule =>
      Object.values(rule.values).some(value => value.includes("var(--blyrics-video-"))
    );
    const key = JSON.stringify([video, next]);
    if (key !== previousTheme) {
      previousTheme = key;
      wantsPalette = video;
      themeValues = next;
      void configure();
    }
  };
  chrome.storage.onChanged.addListener(changed);
  onTheme(playbackTheme);
  return () => {
    disposed = true;
    onTheme = undefined;
    chrome.storage.onChanged.removeListener(changed);
    stop();
  };
}
