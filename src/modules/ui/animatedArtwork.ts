import { loadReadable } from "@core/browser";
import {
  AD_PLAYING_ATTR,
  ANIMATED_ART_API,
  ANIMATED_ART_ID,
  ANIMATED_ART_ORIGIN,
  ANIMATED_ART_TTL_MS,
  PLAYER_BACKGROUND_SYNC_INTERVAL_MS,
  PLAYER_BAR_SELECTOR,
  PLAYER_PAGE_ID,
  PLAYER_UI_STATE_ATTRIBUTE,
  PIP_VISIBLE_ATTRIBUTE,
} from "@constants";
import { logCore } from "@core/logger";
import { getSyncStorage, getTransientStorage, setTransientStorage } from "@core/storage";
import { coverRenditions, pickRendition, type Rendition } from "@modules/ui/coverRenditions";
import { type ObserverHandle, observeResize } from "@modules/ui/layout/layoutWidth";
import { isPlayerPageClosed } from "@modules/ui/lyricsHostState";
import {
  getPlayerVideo,
  isAdPlaying,
  isVideoModeShown,
  VIDEO_MODE_ATTR,
} from "@modules/ui/playerControls/playerBarControls";

/** As large as the cover gets in the lyrics window, but for a tall and wide one. */
const LYRICS_WINDOW_COVER_PX = 400;

type Track = { title: string; artist: string; album: string; duration: number };
let track: Track | undefined;
let changed: (() => void) | undefined;
let syncBackground: (() => void) | undefined;

// A browse canvas mounts outside the player subtree observed below.
export function updateArtworkVisibility() {
  syncBackground?.();
}

export function setArtworkTrack(next?: Track) {
  track = next;
  changed?.();
}

function trustedUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.origin === ANIMATED_ART_ORIGIN && url.protocol === "https:" && !url.username && !url.password)
    return url.href;
}

async function fetchArtwork(url: string, signal: AbortSignal) {
  const reply = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
  if (!reply.ok) throw Error("Artwork lookup failed (" + reply.status + ")");
  return reply;
}

/** The cover in every size there is, smallest first. */
async function lookup({ title, artist, album, duration }: Track, signal: AbortSignal): Promise<Rendition[]> {
  const key = "blyrics_animated-art:" + JSON.stringify([artist, album, album ? "" : title]);
  const cached: unknown = await getTransientStorage(key);
  if (signal.aborted || cached === false) return [];
  if (Array.isArray(cached) && cached.length && cached.every(({ url }) => trustedUrl(url))) return cached;
  const params = new URLSearchParams({ s: title, a: artist, al: album, d: String(duration || 0) });
  const reply = await fetchArtwork(ANIMATED_ART_API + "?" + params, signal);
  const { videoUrl, animated } = (await reply.json()) as { videoUrl?: unknown; animated?: unknown };
  const largest = trustedUrl(videoUrl);
  if (!largest) {
    if (!signal.aborted && videoUrl === null) void setTransientStorage(key, false, ANIMATED_ART_TTL_MS);
    return [];
  }
  let sizes = [{ url: largest, size: 0 }];
  try {
    const playlist = trustedUrl(animated);
    if (playlist) {
      const reply = await fetchArtwork(playlist, signal);
      const player = document.createElement("video");
      const canPlay = (codecs: string) => !!player.canPlayType(`video/mp4; codecs="${codecs}"`);
      const found = coverRenditions(await reply.text(), playlist, largest, canPlay);
      if (found.length && found.every(({ url }) => trustedUrl(url))) sizes = found;
    }
  } catch (error) {
    if (!signal.aborted) logCore("Animated cover sizes unavailable", error);
    // Asked for again the next time, instead of keeping to the largest for as long as a real answer is kept.
    return sizes;
  }
  if (!signal.aborted) void setTransientStorage(key, sizes, ANIMATED_ART_TTL_MS);
  return sizes;
}

export function watchAnimatedArtwork() {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const observer = new MutationObserver(sync);
  const mount = new MutationObserver(() => {
    if (document.getElementById("thumbnail")) observe();
  });
  let observedHost: HTMLElement | null = null;
  let inView = false;
  const visibility = new IntersectionObserver(entries => {
    const entry = entries.at(-1);
    if (!entry || entry.target !== observedHost) return;
    inView = entry.isIntersecting;
    sync();
  });
  let request: AbortController | undefined;
  let video: HTMLVideoElement | undefined;
  let renditions: Rendition[] = [];
  /** A larger cover on its way in, for one that has outgrown its video. */
  let larger: HTMLVideoElement | undefined;
  /** All there are, with those still loading or fading out. */
  const covers = new Set<HTMLVideoElement>();
  let resize: ObserverHandle | undefined;
  let player: HTMLVideoElement | null = null;
  let enabled = false;
  let initialized = false;

  function visible(playerPageClosed: boolean) {
    return (
      !document.hidden &&
      (inView ||
        (!playerPageClosed && !!document.getElementById("blyrics-gpu-background")?.hasAttribute("data-animated-cover")))
    );
  }

  /** The lyrics window plays a copy of its own, but may take its colors from this one. */
  function unseen() {
    return (
      isPlayerPageClosed(document.getElementById(PLAYER_PAGE_ID)) &&
      !document.getElementById("blyrics-gpu-background")?.hasAttribute("data-browse") &&
      !(
        document.documentElement.hasAttribute(PIP_VISIBLE_ATTRIBUTE) &&
        document.getElementById("blyrics-gpu-background")?.hasAttribute("data-palette")
      )
    );
  }

  function playback() {
    if (!video) return;
    // Behind a closed player page, load as far as the first frame, ready for when it opens.
    if (
      !visible(video.hasAttribute("data-ready") && unseen()) ||
      !player ||
      player.paused ||
      player.ended ||
      player.seeking ||
      player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ||
      reduced.matches
    ) {
      video.pause();
    } else if (video.paused) {
      const cover = video;
      void cover.play().catch(error => {
        if (cover !== video || error.name === "AbortError") return;
        logCore("Animated cover unavailable", error);
        removeVideo();
      });
    }
    grow();
  }

  function discard(cover: HTMLVideoElement) {
    covers.delete(cover);
    cover.remove();
    cover.pause();
    cover.removeAttribute("src");
    cover.load();
  }

  function removeVideo() {
    video = larger = undefined;
    covers.forEach(discard);
  }

  function rendition(host: HTMLElement) {
    // It fills the box, so the longer side decides.
    return pickRendition(renditions, Math.max(host.offsetWidth, host.offsetHeight) * devicePixelRatio);
  }

  function createCover(url: string) {
    const cover = document.createElement("video");
    cover.id = ANIMATED_ART_ID;
    cover.muted = cover.defaultMuted = cover.loop = cover.playsInline = true;
    cover.disablePictureInPicture = cover.disableRemotePlayback = true;
    cover.setAttribute("aria-hidden", "true");
    cover.preload = "none";
    loadReadable(cover, url);
    covers.add(cover);
    return cover;
  }

  function show(host: HTMLElement) {
    const url = rendition(host)?.url;
    if (!url) return;
    const cover = createCover(url);
    // It has its own size, and shouldn't start over when the cover here moves on to another file.
    cover.dataset.lyricsWindowSrc = pickRendition(renditions, LYRICS_WINDOW_COVER_PX * devicePixelRatio)?.url;
    video = cover;
    cover.addEventListener(
      "playing",
      () => {
        cover.toggleAttribute("data-ready", true);
        if (cover === video) playback();
      },
      { once: true }
    );
    cover.addEventListener(
      "error",
      () => {
        if (cover !== video) return;
        removeVideo();
        // The largest is the one file the lookup itself named.
        const largest = renditions.at(-1);
        if (!largest || largest.url === url) return;
        renditions = [largest];
        show(host);
      },
      { once: true }
    );
    host.append(cover);
    playback();
  }

  /** Moves on to a larger rendition, at the same moment, once the cover is shown too large for its video. */
  function grow() {
    if (!video?.videoWidth || larger || !observedHost || !visible(unseen())) return;
    const next = rendition(observedHost);
    if (!next || next.size <= video.videoWidth) return;
    const old = video;
    const cover = createCover(next.url);
    cover.dataset.lyricsWindowSrc = old.dataset.lyricsWindowSrc;
    larger = cover;
    cover.addEventListener(
      "error",
      () => {
        if (cover === video) removeVideo();
        if (cover !== larger) return;
        // Keep the one there is, and don't try again for this song.
        larger = undefined;
        renditions = [];
        discard(cover);
      },
      { once: true }
    );
    // The old one played on while this one loaded, so catch up with it first.
    cover.addEventListener("canplay", () => (cover.currentTime = old.currentTime), { once: true });
    cover.addEventListener(
      "seeked",
      () => {
        if (cover !== larger) return;
        larger = undefined;
        video = cover;
        cover.toggleAttribute("data-ready", true);
        // The old one fades out on top. The background takes the first it finds, and needs a moment to notice.
        old.before(cover);
        old.toggleAttribute("data-ready", false);
        window.setTimeout(() => discard(old), 2 * PLAYER_BACKGROUND_SYNC_INTERVAL_MS);
        playback();
      },
      { once: true }
    );
    cover.preload = "auto";
  }

  function clear() {
    request?.abort();
    request = undefined;
    resize?.destroy();
    resize = undefined;
    renditions = [];
    removeVideo();
    player = null;
  }

  function sync() {
    if (!enabled || !track) return;
    const host = document.getElementById("thumbnail");
    if (host !== observedHost) {
      observe();
      return;
    }
    const next = getPlayerVideo(document);
    mount.disconnect();
    if (
      !next ||
      reduced.matches ||
      isVideoModeShown(document) ||
      isAdPlaying(document) ||
      document.querySelector(
        "#movie_player.ad-showing,#movie_player.ad-interrupting,#bls-video,#better-lyrics-kawarp-player"
      )
    ) {
      clear();
      return;
    }
    if (!host) {
      const root = document.querySelector("ytmusic-player") ?? document.getElementById("player-page");
      if (root && (!document.hidden || document.documentElement.hasAttribute(PIP_VISIBLE_ATTRIBUTE)))
        mount.observe(root, { childList: true, subtree: true });
      return;
    }
    if (next !== player || (video && video.parentElement !== host)) clear();
    if (request) {
      playback();
      return;
    }
    if (next.paused || next.ended || (!visible(false) && !document.documentElement.hasAttribute(PIP_VISIBLE_ATTRIBUTE)))
      return;

    player = next;
    request = new AbortController();
    const { signal } = request;
    for (const event of ["pause", "ended", "seeking", "seeked", "waiting"])
      player.addEventListener(event, playback, { signal });
    void lookup(track, signal)
      .then(sizes => {
        if (signal.aborted || !host.isConnected) return;
        renditions = sizes;
        show(host);
        // In screen pixels, so that moving to a sharper display counts too.
        resize = observeResize([host], grow, { box: "device-pixel-content-box" });
      })
      .catch(error => {
        if (!signal.aborted) logCore("Animated album art unavailable", error);
      });
  }

  function observe() {
    observer.disconnect();
    mount.disconnect();
    visibility.disconnect();
    observedHost = null;
    inView = false;
    clear();
    if (!enabled || !track) return;
    const page = document.getElementById("player-page");
    const bar = document.querySelector(PLAYER_BAR_SELECTOR);
    const movie = document.getElementById("movie_player");
    const host = document.getElementById("thumbnail");
    observedHost = host;
    if (page)
      observer.observe(page, {
        childList: true,
        attributes: true,
        attributeFilter: [VIDEO_MODE_ATTR, PLAYER_UI_STATE_ATTRIBUTE],
      });
    if (bar) observer.observe(bar, { attributes: true, attributeFilter: [AD_PLAYING_ATTR] });
    if (movie) observer.observe(movie, { attributes: true, attributeFilter: ["class"] });
    if (host) {
      for (let node: HTMLElement | null = host; node && node !== page; node = node.parentElement)
        observer.observe(node, { childList: true });
      visibility.observe(host);
    }
    if (document.body) observer.observe(document.body, { childList: true });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [PIP_VISIBLE_ATTRIBUTE] });
    sync();
  }

  function playing(event: Event) {
    if (event.target !== video && event.target === getPlayerVideo(document)) sync();
  }
  function configure(active: boolean) {
    enabled = active;
    reduced.removeEventListener("change", sync);
    document.removeEventListener("visibilitychange", sync);
    document.removeEventListener("playing", playing, true);
    if (enabled) {
      reduced.addEventListener("change", sync);
      document.addEventListener("visibilitychange", sync);
      document.addEventListener("playing", playing, true);
    }
    observe();
  }
  function settings(changes: Record<string, chrome.storage.StorageChange>, area: string) {
    if (area !== "sync" || !changes.isAnimatedAlbumArtEnabled) return;
    initialized = true;
    configure(changes.isAnimatedAlbumArtEnabled.newValue !== false);
  }
  changed = observe;
  syncBackground = sync;
  chrome.storage.onChanged.addListener(settings);
  void getSyncStorage<{ isAnimatedAlbumArtEnabled?: boolean }>("isAnimatedAlbumArtEnabled")
    .then(prefs => {
      if (!initialized) configure(prefs.isAnimatedAlbumArtEnabled !== false);
    })
    .catch(error => logCore("Animated artwork settings unavailable", error));
  return () => {
    initialized = true;
    changed = undefined;
    syncBackground = undefined;
    track = undefined;
    chrome.storage.onChanged.removeListener(settings);
    configure(false);
  };
}
