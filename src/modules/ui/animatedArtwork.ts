import {
  AD_PLAYING_ATTR,
  ANIMATED_ART_API,
  ANIMATED_ART_ID,
  ANIMATED_ART_ORIGIN,
  ANIMATED_ART_TTL_MS,
  PLAYER_BAR_SELECTOR,
  PLAYER_PAGE_ID,
  PLAYER_UI_STATE_ATTRIBUTE,
} from "@constants";
import { logCore } from "@core/logger";
import { getSyncStorage, getTransientStorage, setTransientStorage } from "@core/storage";
import { isPlayerPageClosed } from "@modules/ui/lyricsHostState";
import {
  getPlayerVideo,
  isAdPlaying,
  isVideoModeShown,
  VIDEO_MODE_ATTR,
} from "@modules/ui/playerControls/playerBarControls";

type Track = { title: string; artist: string; album: string; duration: number };
let track: Track | undefined;
let changed: (() => void) | undefined;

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

async function lookup({ title, artist, album, duration }: Track, signal: AbortSignal) {
  const key = "blyrics_animated-art:" + JSON.stringify([artist, album, album ? "" : title]);
  const cached: unknown = await getTransientStorage(key);
  if (signal.aborted || cached === false) return;
  const hit = trustedUrl(cached);
  if (hit) return hit;
  const params = new URLSearchParams({ s: title, a: artist, al: album, d: String(duration || 0) });
  const reply = await fetch(ANIMATED_ART_API + "?" + params, {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
  });
  if (!reply.ok) throw Error("Artwork lookup failed (" + reply.status + ")");
  const { videoUrl } = (await reply.json()) as { videoUrl?: unknown };
  const url = trustedUrl(videoUrl);
  if (!signal.aborted && (url || videoUrl === null)) void setTransientStorage(key, url ?? false, ANIMATED_ART_TTL_MS);
  return url;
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
      !(
        document.documentElement.hasAttribute("blyrics-pip-visible") &&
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
  }

  function removeVideo() {
    if (!video) return;
    video.remove();
    video.pause();
    video.removeAttribute("src");
    video.load();
    video = undefined;
  }

  function clear() {
    request?.abort();
    request = undefined;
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
      if (root && (!document.hidden || document.documentElement.hasAttribute("blyrics-pip-visible")))
        mount.observe(root, { childList: true, subtree: true });
      return;
    }
    if (next !== player || (video && video.parentElement !== host)) clear();
    if (request) {
      playback();
      return;
    }
    if (next.paused || next.ended || (!visible(false) && !document.documentElement.hasAttribute("blyrics-pip-visible")))
      return;

    player = next;
    request = new AbortController();
    const { signal } = request;
    for (const event of ["pause", "ended", "seeking", "seeked", "waiting"])
      player.addEventListener(event, playback, { signal });
    void lookup(track, signal)
      .then(url => {
        if (!url || signal.aborted || !host.isConnected) return;
        const cover = document.createElement("video");
        video = cover;
        cover.id = ANIMATED_ART_ID;
        cover.muted = cover.defaultMuted = cover.loop = cover.playsInline = true;
        cover.disablePictureInPicture = cover.disableRemotePlayback = true;
        cover.setAttribute("aria-hidden", "true");
        cover.preload = "none";
        cover.crossOrigin = "anonymous";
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
            if (cover === video) removeVideo();
          },
          { once: true }
        );
        cover.src = url;
        host.append(cover);
        playback();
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
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["blyrics-pip-visible"] });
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
  chrome.storage.onChanged.addListener(settings);
  void getSyncStorage<{ isAnimatedAlbumArtEnabled?: boolean }>("isAnimatedAlbumArtEnabled")
    .then(prefs => {
      if (!initialized) configure(prefs.isAnimatedAlbumArtEnabled !== false);
    })
    .catch(error => logCore("Animated artwork settings unavailable", error));
  return () => {
    initialized = true;
    changed = undefined;
    track = undefined;
    chrome.storage.onChanged.removeListener(settings);
    configure(false);
  };
}
