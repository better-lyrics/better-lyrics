import {
  PALETTE_SIZE_PX,
  VIDEO_PALETTE_INTERVAL_MS,
  VIDEO_PALETTE_MAX_AGE_S,
  VIDEO_PALETTE_REPLY_TIMEOUT_MS,
} from "@constants";
import { logCore } from "@core/logger";
import { getPlayerVideo, isAdPlaying, isVideoModeShown } from "@modules/ui/playerControls/playerBarControls";

interface Swatch {
  r: number;
  g: number;
  b: number;
  count: number;
}

function hex({ r, g, b }: Swatch): string {
  return "#" + [r, g, b].map(channel => Math.round(channel).toString(16).padStart(2, "0")).join("");
}

function palette(pixels: Uint8ClampedArray, source: "album" | "video") {
  const buckets = new Map<number, Swatch>();
  const brightness: number[] = [];
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    let swatch = buckets.get(key);
    if (!swatch) {
      swatch = { r: 0, g: 0, b: 0, count: 0 };
      buckets.set(key, swatch);
    }
    swatch.r += r;
    swatch.g += g;
    swatch.b += b;
    swatch.count++;
    brightness.push((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255);
  }
  if (!buckets.size) return;
  const colors = [...buckets.values()];
  for (const color of colors) {
    color.r /= color.count;
    color.g /= color.count;
    color.b /= color.count;
  }
  const best = (score: (color: Swatch) => number) => colors.reduce((a, b) => (score(b) > score(a) ? b : a));
  const dominant = best(c => c.count);
  // Give small patches of saturated color a chance against large neutral backgrounds.
  const accent = ({ r, g, b, count }: Swatch) => Math.sqrt(count) * (32 + Math.max(r, g, b) - Math.min(r, g, b));
  const primary = best(accent);
  const secondary = best(c => accent(c) * Math.hypot(c.r - primary.r, c.g - primary.g, c.b - primary.b));
  brightness.sort((a, b) => a - b);
  return {
    [`--blyrics-${source}-primary`]: hex(primary),
    [`--blyrics-${source}-secondary`]: hex(secondary),
    [`--blyrics-${source}-dominant`]: hex(dominant),
    [`--blyrics-${source}-brightness`]: brightness[Math.floor(brightness.length * 0.9)].toFixed(3),
  };
}

type Palette = ReturnType<typeof palette>;

function publish(previous: Palette, next: Palette) {
  const style = document.documentElement.style;
  if (next) {
    for (const [key, value] of Object.entries(next)) {
      if (value !== previous?.[key]) style.setProperty(key, value);
    }
  } else if (previous) {
    for (const key of Object.keys(previous)) style.removeProperty(key);
  }
  return next;
}

function sampler() {
  return new OffscreenCanvas(PALETTE_SIZE_PX, PALETTE_SIZE_PX).getContext("2d", { willReadFrequently: true });
}

let artwork: string | undefined;
let image: HTMLImageElement | undefined;
let album: Palette;
let onAlbum: ((colors: Palette) => void) | undefined;

export function getThemeArtwork() {
  return artwork;
}

let backgroundSample: { video: HTMLVideoElement; url: string; pixels: Uint8ClampedArray; time: number } | undefined;
export function wantsVideoColors() {
  return !!resetVideo;
}
export function setBackgroundSample(video?: HTMLVideoElement, pixels?: Uint8ClampedArray) {
  backgroundSample =
    video && pixels && resetVideo ? { video, url: video.currentSrc, pixels, time: video.currentTime } : undefined;
}

function sampleArtwork() {
  if (!artwork || !onAlbum || image || album) return;
  const candidate = new Image();
  image = candidate;
  candidate.crossOrigin = "anonymous";
  candidate.onload = () => {
    if (image !== candidate) return;
    image = undefined;
    try {
      const context = sampler();
      if (!context) return;
      context.drawImage(candidate, 0, 0, PALETTE_SIZE_PX, PALETTE_SIZE_PX);
      album = publish(album, palette(context.getImageData(0, 0, PALETTE_SIZE_PX, PALETTE_SIZE_PX).data, "album"));
    } catch (error) {
      logCore("Could not sample album art", error);
      return;
    }
    if (album) onAlbum?.(album);
  };
  candidate.onerror = () => {
    if (image === candidate) image = undefined;
  };
  candidate.src = artwork;
}

export function setThemeArtwork(url?: string) {
  if (url === artwork) return;
  resetVideo?.();
  artwork = url;
  image = undefined;
  if (album) {
    album = publish(album, undefined);
    onAlbum?.(undefined);
  }
  sampleArtwork();
}

// The request is scoped to the current video. Shaders acknowledges synchronously
// with preventDefault and replies with a JSON string across the isolated worlds.
const REQUEST = "blyrics:video-palette:v1";
const RESPONSE = "blyrics:video-colors:v1";
let requestId = 0;
let resetVideo: (() => void) | undefined;

function decodeColors(detail: unknown, id: string): Palette {
  if (typeof detail !== "string" || detail.length > 100) return;
  let decodedPalette: unknown;
  try {
    decodedPalette = JSON.parse(detail);
  } catch {
    logCore("Ignoring invalid JSON in a shared video palette reply");
    return;
  }
  if (!Array.isArray(decodedPalette) || decodedPalette.length !== 5 || decodedPalette[0] !== id) return;
  const [, primary, secondary, dominant, brightness] = decodedPalette;
  if (![primary, secondary, dominant].every(value => Number.isInteger(value) && value >= 0 && value <= 0xffffff))
    return;
  if (!Number.isFinite(brightness) || brightness < 0 || brightness > 1) return;
  const rgb = (value: number) => "#" + value.toString(16).padStart(6, "0");
  return {
    "--blyrics-video-primary": rgb(primary),
    "--blyrics-video-secondary": rgb(secondary),
    "--blyrics-video-dominant": rgb(dominant),
    "--blyrics-video-brightness": brightness.toFixed(3),
  };
}

function followVideo() {
  let context: ReturnType<typeof sampler> | undefined;
  let colors: Palette;
  let lastTime = -1;
  let current: HTMLVideoElement | null = null;
  let source: string | undefined;
  let failed = false;
  let blended = false;
  let cancel: (() => void) | undefined;

  function update(next: Palette) {
    colors = publish(colors, next);
    document.dispatchEvent(new Event("blyrics:video-colors-changed"));
  }
  function reset() {
    cancel?.();
    backgroundSample = undefined;
    if (colors) update(undefined);
    lastTime = -1;
    blended = false;
    failed = false;
  }
  function player() {
    return isVideoModeShown(document) &&
      !isAdPlaying(document) &&
      !document.querySelector("#movie_player.ad-showing, #movie_player.ad-interrupting")
      ? getPlayerVideo(document)
      : null;
  }
  function visible() {
    return !document.hidden || document.documentElement.hasAttribute("blyrics-pip-visible");
  }
  function sample() {
    if (!visible()) return;
    const video = player();
    if (video !== current || video?.currentSrc !== source) {
      current?.removeEventListener("seeking", reset);
      current?.removeEventListener("emptied", reset);
      reset();
      current = video;
      source = video?.currentSrc;
      video?.addEventListener("seeking", reset);
      video?.addEventListener("emptied", reset);
    }
    if (!video || !video.videoWidth || video.error || video.ended) return reset();
    if (cancel || video.seeking || video.readyState < 2 || video.currentTime === lastTime) return;
    if (
      backgroundSample?.video === video &&
      backgroundSample.url === source &&
      Math.abs(backgroundSample.time - video.currentTime) < VIDEO_PALETTE_MAX_AGE_S
    ) {
      blended = false;
      lastTime = video.currentTime;
      update(palette(backgroundSample.pixels, "video"));
      return;
    }
    const id = String(++requestId);
    let timeout: number | undefined;
    function cleanup() {
      video?.removeEventListener(RESPONSE, receive);
      window.clearTimeout(timeout);
      cancel = undefined;
    }
    function finish(shared?: Palette) {
      cleanup();
      if (
        !video ||
        !visible() ||
        video !== player() ||
        video.currentSrc !== source ||
        video.seeking ||
        video.ended ||
        video.readyState < 2
      )
        return;
      if (shared) {
        blended = false;
        lastTime = video.currentTime;
        update(shared);
        return;
      }
      if (failed) return;
      try {
        context ??= sampler();
        if (!context) return;
        context.globalAlpha = blended ? 0.5 : 1;
        context.drawImage(video, 0, 0, PALETTE_SIZE_PX, PALETTE_SIZE_PX);
        lastTime = video.currentTime;
        blended = true;
        update(palette(context.getImageData(0, 0, PALETTE_SIZE_PX, PALETTE_SIZE_PX).data, "video"));
      } catch (error) {
        logCore("Could not sample the player video", error);
        reset();
        failed = true;
        context = undefined;
      }
    }
    function receive(event: Event) {
      const shared = decodeColors((event as CustomEvent).detail, id);
      if (shared) finish(shared);
    }
    cancel = cleanup;
    video.addEventListener(RESPONSE, receive);
    const unclaimed = video.dispatchEvent(new CustomEvent(REQUEST, { detail: id, cancelable: true }));
    if (cancel !== cleanup) return;
    if (unclaimed) finish();
    else timeout = window.setTimeout(finish, VIDEO_PALETTE_REPLY_TIMEOUT_MS);
  }
  resetVideo = reset;
  let timer: number | undefined;
  function visibility() {
    if (!visible()) {
      window.clearInterval(timer);
      timer = undefined;
      cancel?.();
      backgroundSample = undefined;
    } else if (timer === undefined) {
      timer = window.setInterval(sample, VIDEO_PALETTE_INTERVAL_MS);
      sample();
    }
  }
  // A PiP window can open or close without changing the tab's visibility.
  const pip = new MutationObserver(visibility);
  pip.observe(document.documentElement, { attributeFilter: ["blyrics-pip-visible"] });
  document.addEventListener("visibilitychange", visibility);
  visibility();
  return () => {
    pip.disconnect();
    document.removeEventListener("visibilitychange", visibility);
    window.clearInterval(timer);
    current?.removeEventListener("seeking", reset);
    current?.removeEventListener("emptied", reset);
    resetVideo = undefined;
    reset();
  };
}

let stopVideo: (() => void) | undefined;

export function configureMediaColors(css: string, update?: (colors: Palette) => void) {
  if (/--blyrics-video-(primary|secondary|dominant|brightness)\b/.test(css)) {
    stopVideo ??= followVideo();
  } else {
    stopVideo?.();
    stopVideo = undefined;
  }
  if (/--blyrics-album-(primary|secondary|dominant|brightness)\b/.test(css)) {
    onAlbum = update;
    sampleArtwork();
  } else {
    onAlbum = undefined;
    image = undefined;
    album = publish(album, undefined);
  }
  return album;
}

export function disposeMediaColors() {
  configureMediaColors("");
  artwork = undefined;
}
