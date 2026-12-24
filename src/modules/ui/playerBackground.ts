import { isLoaded, load } from "@braccato/core";
import { PLAYER_BACKGROUND_SYNC_INTERVAL_MS } from "@constants";
import { logCore } from "@core/logger";
import { getAppliedStoreThemeId, getLocalStorage, getSyncStorage } from "@core/storage";
import { getPlayerVideo, isAdPlaying, isVideoModeShown } from "@modules/ui/playerControls/playerBarControls";
import { getThemeArtwork, setBackgroundSample, wantsVideoColors } from "@modules/ui/mediaColors";

type Background = { setSource(source: HTMLVideoElement | HTMLImageElement | null): void; destroy(): void };
type Acquire = (canvas: HTMLCanvasElement) => Promise<unknown>;
type Module = {
  createBackground(
    acquire: Acquire,
    canvas: HTMLCanvasElement,
    options: {
      settings?: unknown;
      hdr: boolean;
      onSample: typeof setBackgroundSample;
      needsSample(): boolean;
      onError(error: unknown): void;
    }
  ): Promise<Background>;
};

const preferences = ["isGpuBackgroundEnabled", "isGpuBackgroundHdrEnabled"];
export function watchPlayerBackground(rendererReady: Promise<void>) {
  const acquire = (load as typeof load & { acquireBackground?: Acquire }).acquireBackground;
  if (!acquire || !navigator.gpu) return () => {};
  let version = 0;
  let timer: number | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let backdrop: Background | undefined;
  let image: HTMLImageElement | undefined;
  let url: string | undefined;
  let retries = 0;
  let disposed = false;
  let pending = false;
  let settings: unknown;
  let hdr = false;
  let playing: HTMLVideoElement | null = null;
  function release() {
    version++;
    pending = false;
    backdrop?.destroy();
    backdrop = undefined;
    canvas?.remove();
    canvas = undefined;
    image = undefined;
    url = undefined;
    playing = null;
    setBackgroundSample();
  }
  function visibility() {
    window.clearInterval(timer);
    timer = undefined;
    if (document.hidden) {
      if (pending) release();
      return;
    }
    timer = window.setInterval(sync, PLAYER_BACKGROUND_SYNC_INTERVAL_MS);
    void sync();
  }
  function stop() {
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
  function updateSource() {
    if (!backdrop) return;
    const video = isVideoModeShown(document) ? getPlayerVideo(document) : null;
    if (playing !== video) setBackgroundSample();
    playing = video;
    if (video) {
      backdrop.setSource(video);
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
    if (!image || image.complete) backdrop.setSource(image?.naturalWidth ? image : null);
  }
  async function sync() {
    if (pending || disposed || document.hidden) return;
    const host = document.getElementById("player-page");
    if (
      !host ||
      host.hidden ||
      !host.getClientRects().length ||
      document.getElementById("better-lyrics-kawarp-player") ||
      isAdPlaying(document) ||
      document.querySelector("#movie_player.ad-showing,#movie_player.ad-interrupting")
    ) {
      if (canvas) release();
      return;
    }
    if (canvas && canvas.parentElement !== host) release();
    if (backdrop) {
      try {
        updateSource();
      } catch (error) {
        fail(error);
      }
      return;
    }
    if (!isLoaded() || !acquire || (!getThemeArtwork() && !isVideoModeShown(document))) return;
    const token = version;
    pending = true;
    const element = document.createElement("canvas");
    element.id = "blyrics-gpu-background";
    element.setAttribute("aria-hidden", "true");
    element.style.cssText =
      "position:absolute;pointer-events:none;z-index:-1;top:calc(-1 * var(--ytmusic-nav-bar-height,64px));left:-240px;width:calc(100% + 240px);height:calc(100% + var(--ytmusic-nav-bar-height,64px) + var(--ytmusic-player-bar-height,72px))";
    try {
      const module: Module = await import(/* webpackIgnore: true */ chrome.runtime.getURL("wasm/background.js"));
      if (token !== version) return;
      const result = await module.createBackground(acquire, element, {
        settings,
        hdr,
        onSample: setBackgroundSample,
        needsSample: wantsVideoColors,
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
      host.prepend(canvas);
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
      if (prefs.isGpuBackgroundEnabled !== true || token !== version) return;
      await rendererReady;
      const id = await getAppliedStoreThemeId();
      const key = id && "storeTheme:" + id;
      const theme = key && (await getLocalStorage<Record<string, { shaderConfig?: unknown }>>([key]))[key];
      if (disposed || token !== version) return;
      settings = theme ? theme.shaderConfig : undefined;
      hdr = prefs.isGpuBackgroundHdrEnabled === true;
      document.addEventListener("visibilitychange", visibility);
      visibility();
    } catch (error) {
      if (token === version) fail(error);
    }
  }
  function changed(changes: Record<string, unknown>, area: string) {
    if (
      (area === "sync" && [...preferences, "themeName"].some(key => key in changes)) ||
      (area === "local" && Object.keys(changes).some(key => key.startsWith("storeTheme:")))
    )
      void configure();
  }
  chrome.storage.onChanged.addListener(changed);
  void configure();
  return () => {
    disposed = true;
    chrome.storage.onChanged.removeListener(changed);
    stop();
  };
}
