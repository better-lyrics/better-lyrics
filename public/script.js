/**
 * @fileoverview YouTube Music player integration for Better Lyrics.
 * Publishes authoritative metadata/state snapshots without driving every
 * animation tick across the MAIN/ISOLATED world boundary.
 */

const primaryVideo = item =>
  item?.playlistPanelVideoRenderer ??
  item?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;

function playerDuration(player) {
  const response = typeof player.getPlayerResponse === "function" ? player.getPlayerResponse() : null;
  const metadata = Number(response?.videoDetails?.lengthSeconds);
  if (Number.isFinite(metadata) && metadata > 0) return metadata;

  const progress = typeof player.getProgressState === "function" ? player.getProgressState() : null;
  const seekable = progress?.duration;
  return Number.isFinite(seekable) && seekable > 0 ? seekable : player.getDuration();
}

function findNextQueueItem(queue, videoId) {
  const index = queue?.getCurrentItemIndex?.();
  if (!Number.isInteger(index) || index < 0) return undefined;
  const items = queue.getItems?.();
  const current = items?.[index];
  const counterpart = current?.playlistPanelVideoWrapperRenderer?.counterpart?.[0];
  if (
    primaryVideo(current)?.videoId !== videoId &&
    counterpart?.counterpartRenderer?.playlistPanelVideoRenderer?.videoId !== videoId
  ) {
    return undefined;
  }

  const next = items[index + 1];
  if (primaryVideo(next)?.videoId) return next;
  const state = queue.store?.getState?.()?.queue;
  return state?.autoplay ? (state.automixItems?.[0] ?? null) : null;
}

const QUEUE_RECHECK_SECONDS = 5;
const QUEUE_RETRY_MS = 1000;
const MAX_QUEUE_ATTEMPTS = 3;

export function createQueueReader(getQueue) {
  let lastVideoId;
  let wasNearEnd = false;
  let nextItem;
  let attemptsLeft = 0;
  let retryAt = 0;

  return (videoId, currentTime, duration, now) => {
    const nearEnd = duration - currentTime <= QUEUE_RECHECK_SECONDS;
    if (lastVideoId !== videoId || (nearEnd && !wasNearEnd)) {
      lastVideoId = videoId;
      attemptsLeft = MAX_QUEUE_ATTEMPTS;
      retryAt = now;
      nextItem = undefined;
    }
    wasNearEnd = nearEnd;
    if (nextItem === undefined && attemptsLeft && now >= retryAt) {
      attemptsLeft--;
      retryAt = now + QUEUE_RETRY_MS;
      try {
        nextItem = findNextQueueItem(getQueue(), videoId);
      } catch (error) {
        console.error(error);
      }
    }
    return nextItem ?? null;
  };
}

/**
 * Extension.js content-script entrypoint. The framework mounts this function and
 * calls the returned cleanup before reinjecting an updated build.
 */
export default function initializePlayerBridge() {
  const PLAYER_SNAPSHOT_INTERVAL_MS = 1000;
  const VIDEO_STATE_EVENTS = [
    "loadedmetadata",
    "durationchange",
    "play",
    "playing",
    "pause",
    "waiting",
    "seeking",
    "seeked",
    "ratechange",
    "ended",
    "emptied",
  ];

  let snapshotInterval;
  let announcedVideoId;
  let cachedContentRect = null;
  let playerResizeObserver = null;
  let observedPlayer = null;
  let observedVideoElement = null;

  const updateVideoAspectRatioVar = video => {
    const style = document.documentElement.style;
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      const ratio = `${video.videoWidth} / ${video.videoHeight}`;
      if (style.getPropertyValue("--blyrics-video-aspect-ratio") !== ratio) {
        style.setProperty("--blyrics-video-aspect-ratio", ratio);
      }
    } else if (style.getPropertyValue("--blyrics-video-aspect-ratio")) {
      style.removeProperty("--blyrics-video-aspect-ratio");
    }
  };

  const readNextQueueItem = createQueueReader(() => document.querySelector("ytmusic-app")?.queue);

  const publishPlayerSnapshot = () => {
    const player = observedPlayer;
    if (!player?.isConnected) return;

    try {
      const { video_id, title, author } = player.getVideoData();
      if (!video_id) return;
      const changed = video_id !== announcedVideoId;
      announcedVideoId = video_id;
      const duration = playerDuration(player);
      if (
        typeof title !== "string" ||
        !title.trim() ||
        typeof author !== "string" ||
        !author.trim() ||
        !Number.isFinite(duration) ||
        duration <= 0
      ) {
        // Let the player finish changing the queue before handing a prefetched song to the view.
        if (changed) {
          setTimeout(() => {
            if (player === observedPlayer && player.isConnected && player.getVideoData()?.video_id === video_id) {
              document.dispatchEvent(new CustomEvent("blyrics-player-video-id", { detail: video_id }));
            }
          }, 0);
        }
        return;
      }

      if (!cachedContentRect && typeof player.getVideoContentRect === "function") {
        cachedContentRect = player.getVideoContentRect();
      }

      const { isPlaying, isBuffering, isSeeking, isUiSeeking } = player.getPlayerStateObject();
      const currentTime = player.getCurrentTime();
      const browserTime = Date.now();
      document.dispatchEvent(
        new CustomEvent("blyrics-send-player-time", {
          detail: {
            currentTime,
            videoId: video_id,
            nextQueueItem: readNextQueueItem(video_id, currentTime, duration, browserTime),
            song: title,
            artist: author,
            duration,
            audioTrackData: player.getAudioTrack(),
            browserTime,
            isPlaying,
            playing: isPlaying && !isBuffering && !isSeeking && !isUiSeeking,
            playbackRate: observedVideoElement?.playbackRate ?? 1,
            // The player's own answer. The volume slider it used to mirror is not in every layout.
            volume: typeof player.getVolume === "function" ? player.getVolume() : undefined,
            muted: typeof player.isMuted === "function" ? player.isMuted() : undefined,
            contentRect: cachedContentRect ?? { width: 0, height: 0 },
          },
        })
      );
    } catch (error) {
      console.log(error);
    }
  };

  const handleVideoStateChange = event => {
    updateVideoAspectRatioVar(observedVideoElement);
    publishPlayerSnapshot();
    // The player advances its queue in a task after the ended event.
    if (event.type === "ended") requestAnimationFrame(publishPlayerSnapshot);
  };

  const detachVideoListeners = () => {
    if (!observedVideoElement) return;
    observedVideoElement.removeEventListener("resize", handleVideoStateChange);
    for (const event of VIDEO_STATE_EVENTS) {
      observedVideoElement.removeEventListener(event, handleVideoStateChange);
    }
    observedVideoElement = null;
  };

  const attachVideoListeners = player => {
    const video = player?.querySelector("video") ?? null;
    if (video === observedVideoElement) return;

    detachVideoListeners();
    observedVideoElement = video;
    if (!video) {
      updateVideoAspectRatioVar(null);
      return;
    }

    video.addEventListener("resize", handleVideoStateChange);
    for (const event of VIDEO_STATE_EVENTS) {
      video.addEventListener(event, handleVideoStateChange);
    }
    updateVideoAspectRatioVar(video);
  };

  const handlePlayerStateChange = () => publishPlayerSnapshot();

  const detachPlayer = () => {
    if (observedPlayer && typeof observedPlayer.removeEventListener === "function") {
      observedPlayer.removeEventListener("onStateChange", handlePlayerStateChange);
    }
    playerResizeObserver?.disconnect();
    playerResizeObserver = null;
    detachVideoListeners();
    observedPlayer = null;
    cachedContentRect = null;
  };

  const attachPlayer = player => {
    if (player === observedPlayer) {
      attachVideoListeners(player);
      return;
    }

    detachPlayer();
    observedPlayer = player;

    if (typeof player.addEventListener === "function") {
      player.addEventListener("onStateChange", handlePlayerStateChange);
    }

    playerResizeObserver = new ResizeObserver(() => {
      if (typeof player.getVideoContentRect === "function") {
        cachedContentRect = player.getVideoContentRect();
      }
      attachVideoListeners(player);
      updateVideoAspectRatioVar(observedVideoElement);
    });
    playerResizeObserver.observe(player);
    attachVideoListeners(player);
  };

  const checkPlayerAndPublish = () => {
    const player = document.getElementById("movie_player");
    if (player) attachPlayer(player);
    else if (observedPlayer) detachPlayer();
    updateVideoAspectRatioVar(observedVideoElement);

    publishPlayerSnapshot();
  };

  // -- Snapshot timer visibility --------------------------
  const syncSnapshotTimer = () => {
    if (document.hidden && !document.documentElement.hasAttribute("blyrics-pip-visible")) {
      clearInterval(snapshotInterval);
      snapshotInterval = undefined;
    } else if (snapshotInterval === undefined) {
      snapshotInterval = setInterval(checkPlayerAndPublish, PLAYER_SNAPSHOT_INTERVAL_MS);
      checkPlayerAndPublish();
    }
  };
  const pip = new MutationObserver(syncSnapshotTimer);
  pip.observe(document.documentElement, { attributeFilter: ["blyrics-pip-visible"] });
  // The isolated world requests a snapshot on startup and when the lyrics tab reopens.
  document.addEventListener("blyrics-request-player-time", checkPlayerAndPublish);
  document.addEventListener("visibilitychange", syncSnapshotTimer);
  const stopPlayerBridge = () => {
    pip.disconnect();
    document.removeEventListener("blyrics-request-player-time", checkPlayerAndPublish);
    document.removeEventListener("visibilitychange", syncSnapshotTimer);
    clearInterval(snapshotInterval);
    detachPlayer();
  };

  window.addEventListener("unload", stopPlayerBridge);

  const handleSeek = event => {
    const player = document.getElementById("movie_player");
    const seekTime = event.detail ?? 0;
    if (player && seekTime >= 0) {
      player.seekTo(seekTime, true);
      player.playVideo();
    }
  };

  const handlePlayerControl = event => {
    const player = document.getElementById("movie_player");
    if (!player) return;
    switch (event.detail) {
      case "previous":
        if (typeof player.previousVideo === "function") player.previousVideo();
        break;
      case "play-pause": {
        const playing = player.getPlayerStateObject?.().isPlaying === true;
        if (playing) player.pauseVideo();
        else player.playVideo();
        break;
      }
      case "next":
        if (typeof player.nextVideo === "function") player.nextVideo();
        break;
    }
  };

  const handleSetVolume = event => {
    const level = Number(event.detail);
    if (!Number.isFinite(level)) return;
    const wanted = Math.min(100, Math.max(0, Math.round(level)));
    const slider = document.querySelector("ytmusic-player-bar #volume-slider");
    if (slider) {
      slider.value = wanted;
      slider.dispatchEvent(new CustomEvent("change", { bubbles: true }));
      return;
    }
    // The newer player bar has a plain range input instead, which follows input events as it
    // would a drag, so the bar keeps showing the level it plays at.
    const range = document.querySelector('ytmusic-miniplayer slider-shape input[type="range"][max="100"]');
    if (range) {
      range.value = String(wanted);
      range.dispatchEvent(new Event("input", { bubbles: true }));
      range.dispatchEvent(new Event("change", { bubbles: true }));
    }
    // Whatever the bar is made of, the player itself takes a level.
    const player = document.getElementById("movie_player");
    if (typeof player?.setVolume !== "function" || typeof player.getVolume !== "function") return;
    if (Math.abs(player.getVolume() - wanted) > 1) player.setVolume(wanted);
  };

  document.addEventListener("blyrics-seek-to", handleSeek);
  document.addEventListener("blyrics-player-control", handlePlayerControl);
  document.addEventListener("blyrics-set-volume", handleSetVolume);

  syncSnapshotTimer();
  if (snapshotInterval === undefined) checkPlayerAndPublish();

  return () => {
    stopPlayerBridge();
    window.removeEventListener("unload", stopPlayerBridge);
    document.removeEventListener("blyrics-seek-to", handleSeek);
    document.removeEventListener("blyrics-player-control", handlePlayerControl);
    document.removeEventListener("blyrics-set-volume", handleSetVolume);
    document.documentElement.style.removeProperty("--blyrics-video-aspect-ratio");
  };
}
