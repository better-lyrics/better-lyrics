import { isLoaded, load } from "@braccato/core";
import {
  ANIMATED_ART_ID,
  PLAYER_BACKGROUND_SYNC_INTERVAL_MS,
  PLAYER_PAGE_ID,
  PLAYER_UI_STATE_ATTRIBUTE,
} from "@constants";
import { logCore } from "@core/logger";
import { getSyncStorage } from "@core/storage";
import { getPlayerVideo, isAdPlaying, isVideoModeShown } from "@modules/ui/playerControls/playerBarControls";
import { backgroundTheme, readBackgroundValues, type BackgroundValues } from "@core/backgroundSettings";
import { updateArtworkVisibility } from "@modules/ui/animatedArtwork";
import { backgroundBeat } from "@modules/ui/backgroundBeat";
import { playbackTheme, type PlaybackTheme } from "@core/lyricsTheme/program";
import { isPlayerPageClosed } from "@modules/ui/lyricsHostState";
import { getThemeArtwork } from "@modules/ui/mediaColors";

declare const __BL_WEBGL_BACKGROUND__: boolean;

type Background = {
  setSource(source: HTMLVideoElement | HTMLImageElement | null, playback?: HTMLVideoElement | null): void;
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
      beat?: (now: number) => number;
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

function mountBackground(host: HTMLElement, canvas: HTMLCanvasElement) {
  const syncOpacity = () => host.toggleAttribute("blyrics-background-opaque", canvas.hasAttribute("data-opaque"));
  const observer = new MutationObserver(syncOpacity);
  host.prepend(canvas);
  if (canvas.hasAttribute("data-browse")) updateArtworkVisibility();
  observer.observe(canvas, { attributes: true, attributeFilter: ["data-opaque"] });
  syncOpacity();
  return () => {
    observer.disconnect();
    host.removeAttribute("blyrics-background-opaque");
    canvas.remove();
    if (canvas.hasAttribute("data-browse")) updateArtworkVisibility();
  };
}

function browseHost() {
  if (location.pathname === "/search") return document.getElementById("search-page");
  return Array.from(document.querySelectorAll<HTMLElement>(".background-gradient.ytmusic-browse-response")).find(
    element => element.getClientRects().length
  );
}

const preferences = ["isGpuBackgroundEnabled", "isGpuBackgroundHdrEnabled", "backgroundSettings"];
export function watchPlayerBackground(rendererReady: Promise<void>) {
  const acquire = (load as typeof load & { acquireBackground?: Acquire }).acquireBackground;
  let webgl = !acquire || !navigator.gpu;
  if (webgl && !__BL_WEBGL_BACKGROUND__) return () => {};
  let version = 0;
  let timer: number | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let unmount: (() => void) | undefined;
  let backdrop: Background | undefined;
  let videoPalette: Background | undefined;
  let image: HTMLImageElement | undefined;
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
    const cover = document.getElementById(ANIMATED_ART_ID) as HTMLVideoElement | null;
    if (cover?.hasAttribute("data-ready") && cover.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return cover;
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
    const resumed = held;
    held = unseen();
    const playback = held ? halted : player;

    const cover = video ? undefined : animatedCover();
    const listen =
      drawing &&
      !held &&
      !document.hidden &&
      !reduced.matches &&
      overrides.audioResponsive &&
      (!(video || cover) || overrides.videoAudioResponsive !== false);
    beat.connect(
      listen && player && !player.paused && !player.ended && player.readyState >= 2 ? player : null,
      Number(overrides.audioBeatThreshold ?? 0.75)
    );

    if (video || videoPalette) {
      // The video played on while the background held still. If it's paused by now, no new frame
      // will say so, and only a new source is captured regardless.
      const target = videoPalette ?? backdrop;
      if (resumed && !held && movie?.paused) target.setSource(null);
      target.setSource(movie, playback);
      if (video) return;
    }
    if (cover) {
      backdrop.setSource(cover, playback);
      return;
    }
    const next = getThemeArtwork();
    if (next !== url) {
      url = next;
      image = undefined;
      if (next) {
        const candidate = new Image();
        candidate.crossOrigin = "anonymous";
        candidate.src = next;
        image = candidate;
      }
    }
    if (!image || image.complete) backdrop.setSource(image?.naturalWidth ? image : null, playback);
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
    const browsing = overrides.showOnBrowsePages && isPlayerPageClosed(playerPage);
    const host = browsing ? browseHost() : playerPage;
    const render =
      enabled &&
      owner === document &&
      !!host &&
      !host.hidden &&
      !!host.getClientRects().length &&
      !document.getElementById("better-lyrics-kawarp-player") &&
      !(
        browsing &&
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
    element.toggleAttribute("data-animated-cover", overrides.videoEnabled !== false);
    element.toggleAttribute("data-palette", palette);
    element.toggleAttribute("data-even", !Object.keys(overrides).some(name => /(BlurPasses|Dithering)$/.test(name)));
    element.toggleAttribute("data-browse", render && !!browsing);
    element.style.cssText = browsing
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
        beat: overrides.audioResponsive ? beat.sample : undefined,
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
      if (render && host) unmount = mountBackground(host, canvas);
      updateSource();
    } catch (error) {
      if (token === version) fail(error);
    }
  }
  async function configure() {
    stop();
    const token = version;
    retries = 0;
    try {
      const prefs = await getSyncStorage<Record<string, unknown>>(preferences);
      if (token !== version) return;
      overrides = { ...readBackgroundValues(prefs.backgroundSettings), ...themeValues };
      enabled = prefs.isGpuBackgroundEnabled !== false;
      palette = wantsPalette && !webgl;
      if (!enabled && !palette) return;
      await rendererReady;
      if (disposed || token !== version) return;
      hdr = prefs.isGpuBackgroundHdrEnabled === true;
      document.addEventListener("visibilitychange", visibility);
      if (palette)
        pip.observe(document.documentElement, { attributes: true, attributeFilter: ["blyrics-pip-visible"] });
      visibility();
    } catch (error) {
      if (token === version) fail(error);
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
