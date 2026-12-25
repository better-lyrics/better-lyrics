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
import type { PlaybackTheme } from "@core/lyricsTheme/program";
import { isPlayerPageClosed } from "@modules/ui/lyricsHostState";
import { getThemeArtwork } from "@modules/ui/mediaColors";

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
      overrides: Record<string, number | boolean>;
      onError(error: unknown): void;
    }
  ): Promise<Background>;
};

let onTheme: ((theme: PlaybackTheme) => void) | undefined;

export function applyBackgroundTheme(theme: PlaybackTheme) {
  onTheme?.(theme);
}

function mountBackground(host: HTMLElement, canvas: HTMLCanvasElement) {
  const syncOpacity = () => host.toggleAttribute("blyrics-background-opaque", canvas.hasAttribute("data-opaque"));
  const observer = new MutationObserver(syncOpacity);
  host.prepend(canvas);
  observer.observe(canvas, { attributes: true, attributeFilter: ["data-opaque"] });
  syncOpacity();
  return () => {
    observer.disconnect();
    host.removeAttribute("blyrics-background-opaque");
    canvas.remove();
  };
}

const preferences = ["isGpuBackgroundEnabled", "isGpuBackgroundHdrEnabled"];
export function watchPlayerBackground(rendererReady: Promise<void>) {
  const acquire = (load as typeof load & { acquireBackground?: Acquire }).acquireBackground;
  if (!acquire || !navigator.gpu) return () => {};
  let version = 0;
  let timer: number | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let unmount: (() => void) | undefined;
  let backdrop: Background | undefined;
  let image: HTMLImageElement | undefined;
  let url: string | undefined;
  let retries = 0;
  let disposed = false;
  let pending = false;
  let hdr = false;
  let enabled = false;
  let palette = false;
  let drawing = false;
  let overrides: Record<string, number | boolean> = {};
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
    if (++retries > 1) stop();
  }
  function animatedCover() {
    if (overrides.videoEnabled === false || document.hidden) return;
    const cover = document.getElementById(ANIMATED_ART_ID) as HTMLVideoElement | null;
    if (cover?.hasAttribute("data-ready") && cover.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return cover;
  }
  function unseen() {
    return (
      isPlayerPageClosed(watchedPage) &&
      !watchedPage?.checkVisibility({ visibilityProperty: true }) &&
      !(palette && document.documentElement.hasAttribute("blyrics-pip-visible"))
    );
  }
  function updateSource() {
    if (!backdrop) return;
    const player = getPlayerVideo(document);
    const video = isVideoModeShown(document) ? player : null;
    const resumed = held;
    held = unseen();
    const playback = held ? halted : player;

    if (video) {
      // The video played on while the background held still. If it's paused by now, no new frame
      // will say so, and only a new source is captured regardless.
      if (resumed && !held && video.paused) backdrop.setSource(null);
      backdrop.setSource(video, playback);
      return;
    }
    const cover = animatedCover();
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
    const host = document.getElementById(PLAYER_PAGE_ID);
    if (host !== watchedPage) {
      page.disconnect();
      watchedPage = host;
      if (host) page.observe(host, { attributes: true, attributeFilter: [PLAYER_UI_STATE_ATTRIBUTE] });
    }
    const render =
      enabled &&
      owner === document &&
      !!host &&
      !host.hidden &&
      !!host.getClientRects().length &&
      !document.getElementById("better-lyrics-kawarp-player");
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
    if (canvas && (drawing !== render || canvas.ownerDocument !== owner || (render && canvas.parentElement !== host)))
      release();
    if (backdrop) {
      try {
        updateSource();
      } catch (error) {
        fail(error);
      }
      return;
    }
    if (!isLoaded() || !acquire || (!getThemeArtwork() && !isVideoModeShown(document) && !animatedCover())) return;
    const token = version;
    pending = true;
    const element = owner.createElement("canvas");
    element.id = "blyrics-gpu-background";
    element.setAttribute("aria-hidden", "true");
    element.toggleAttribute("data-animated-cover", overrides.videoEnabled !== false);
    element.toggleAttribute("data-palette", palette);
    element.toggleAttribute("data-even", !Object.keys(overrides).some(name => /(BlurPasses|Dithering)$/.test(name)));
    element.style.cssText =
      "position:absolute;pointer-events:none;z-index:-1;top:calc(-1 * var(--ytmusic-nav-bar-height,64px));left:-240px;width:calc(100% + 240px);height:calc(100% + var(--ytmusic-nav-bar-height,64px) + var(--ytmusic-player-bar-height,72px))";
    try {
      const module: Module = await import(/* webpackIgnore: true */ chrome.runtime.getURL("wasm/background.js"));
      if (token !== version) return;
      const result = await module.createBackground(acquire, element, {
        hdr,
        render,
        batch: render,
        palette,
        overrides,
        onError: error => {
          if (token === version) fail(error);
        },
      });
      if (token !== version) {
        result.destroy();
        return;
      }
      pending = false;
      backdrop = result;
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
      enabled = prefs.isGpuBackgroundEnabled !== false;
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
    const next: Record<string, number | boolean> = {};
    const prefix = "blyrics-shader-";
    for (const rule of theme.rules) {
      for (const [key, value] of Object.entries(rule.settings)) {
        if (!key.startsWith(prefix)) continue;
        const name = key.slice(prefix.length);
        if (name === "autoDimBrightArtwork" || name === "videoEnabled" || name === "mediaSceneCut")
          next[name] = value === "true";
        else if (Number.isFinite(Number(value))) next[name] = Number(value);
      }
    }
    const video = theme.rules.some(rule =>
      Object.values(rule.values).some(value => value.includes("var(--blyrics-video-"))
    );
    const key = JSON.stringify([video, next]);
    if (key !== previousTheme) {
      previousTheme = key;
      palette = video;
      overrides = next;
      void configure();
    }
  };
  chrome.storage.onChanged.addListener(changed);
  void configure();
  return () => {
    disposed = true;
    onTheme = undefined;
    chrome.storage.onChanged.removeListener(changed);
    stop();
  };
}
