import type {
  LongBylineText,
  NextResponse,
  QueueItem,
  ThumbnailElement,
} from "@modules/lyrics/requestSniffer/NextResponse";
import { parseTime } from "./utils";
import { logCore } from "@core/logger";

interface Segment {
  primaryVideoStartTimeMilliseconds: number;
  counterpartVideoStartTimeMilliseconds: number;
  durationMilliseconds: number;
}

export interface SegmentMap {
  segment: Segment[];
  reversed?: boolean;
}

interface LyricsInfo {
  hasLyrics: boolean;
  lyrics: string | null;
  sourceText: string | null;
}

export interface VideoMetadata {
  id: string;
  title: string;
  artist: string;
  displayTitle: string;
  displayByline: string;
  album: string;
  isVideo: boolean;
  durationMs: number;
  thumbnail: ThumbnailElement;
  smallThumbnail: ThumbnailElement;
  counterpartVideoId: string | null;
  segmentMap: SegmentMap | null;
}

const browseIdToVideoIdMap = new Map<string, string>();
const videoIdToLyricsMap = new Map<string, LyricsInfo>();
const videoMetaDataMap = new Map<string, VideoMetadata>();
const videoIdToAlbumMap = new Map<string, string | null>();
const REQUEST_REPLAY_EVENT = "blyrics-request-sniff-replay";
const RESPONSE_EVENT = "blyrics-send-response";
const REPLAY_RETRY_DELAY_MS = 100;

function getPlaylistPanelContents(response: NextResponse): QueueItem[] {
  return (
    response.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer
      ?.tabs?.[0]?.tabRenderer.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents ??
    response.continuationContents?.playlistPanelContinuation?.contents ??
    response.onResponseReceivedEndpoints?.[0]?.queueUpdateCommand?.inlineContents?.playlistPanelRenderer?.contents ??
    []
  );
}

function getQueueInserts(response: { queueDatas?: { content?: QueueItem }[] }): QueueItem[] {
  return response.queueDatas?.flatMap(entry => entry.content ?? []) ?? [];
}

function primaryVideo(item: QueueItem) {
  return (
    item.playlistPanelVideoRenderer ??
    item.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer
  );
}

function counterpartVideo(item: QueueItem) {
  return item.playlistPanelVideoWrapperRenderer?.counterpart?.[0]?.counterpartRenderer?.playlistPanelVideoRenderer;
}

type QueueVideo = NonNullable<ReturnType<typeof primaryVideo> | ReturnType<typeof counterpartVideo>>;

function extractByLineInfo(longByLineText: LongBylineText): [string, string] {
  const artists: string[] = [];
  let album = "";
  const runs = longByLineText?.runs;
  if (!runs) {
    return ["", album];
  }
  for (const run of runs) {
    const browse = run.navigationEndpoint?.browseEndpoint;
    const pageType = browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
    if (pageType === "MUSIC_PAGE_TYPE_ALBUM") {
      album = run.text;
    } else if (browse) {
      artists.push(run.text);
    }
  }

  if (artists.length === 0) {
    // Topic uploads list every artist in a single unlinked run before the first separator
    const bulletIndex = runs.findIndex(run => run.text.trim() === "•");
    const namedRuns = bulletIndex === -1 ? runs : runs.slice(0, bulletIndex);
    return [
      namedRuns
        .map(run => run.text)
        .join("")
        .trim(),
      album,
    ];
  }

  return [artists.join(", "), album];
}

function readVideo(video: QueueVideo, localized?: QueueVideo): VideoMetadata | null {
  const title = video.title?.runs?.[0]?.text;
  const thumbnails = video.thumbnail?.thumbnails;
  const thumbnail = thumbnails?.at(-1);
  if (!video.videoId || !title || !thumbnail || !thumbnails) return null;

  const byline = video.longBylineText ?? video.shortBylineText;
  const [artist, album] = extractByLineInfo(byline);
  return {
    id: video.videoId,
    title,
    artist,
    album,
    displayTitle: localized?.title?.runs?.[0]?.text ?? title,
    displayByline:
      ((localized?.longBylineText ?? byline)?.runs ?? [])
        .map(run => run.text)
        .join("")
        .trim() || artist,
    isVideo: thumbnail.height !== thumbnail.width,
    durationMs: parseTime(video.lengthText?.runs?.[0]?.text) || 0,
    thumbnail,
    smallThumbnail: thumbnails[0],
    counterpartVideoId: null,
    segmentMap: null,
  };
}

function cacheQueueItems(
  items: QueueItem[],
  localizedItems: QueueItem[],
  source: "network" | "live" = "network"
): void {
  const localized = new Map<string, QueueVideo>();
  for (const item of localizedItems) {
    for (const video of [primaryVideo(item), counterpartVideo(item)]) {
      if (video) localized.set(video.videoId, video);
    }
  }

  for (const item of items) {
    const video = primaryVideo(item);
    if (!video) continue;
    const primary = readVideo(video, localized.get(video.videoId));
    if (!primary) continue;
    const other = counterpartVideo(item);
    const counterpart = other && readVideo(other, localized.get(other.videoId));
    if (counterpart) {
      primary.counterpartVideoId = counterpart.id;
      counterpart.counterpartVideoId = primary.id;
      const segments = item.playlistPanelVideoWrapperRenderer?.counterpart?.[0]?.segmentMap?.segment;
      if (segments) {
        primary.segmentMap = { reversed: false, segment: [] };
        counterpart.segmentMap = { reversed: true, segment: [] };
        for (const segment of segments) {
          const start = Number(segment.primaryVideoStartTimeMilliseconds);
          const otherStart = Number(segment.counterpartVideoStartTimeMilliseconds);
          const durationMilliseconds = Number(segment.durationMilliseconds);
          primary.segmentMap.segment.push({
            primaryVideoStartTimeMilliseconds: start,
            counterpartVideoStartTimeMilliseconds: otherStart,
            durationMilliseconds,
          });
          counterpart.segmentMap.segment.push({
            primaryVideoStartTimeMilliseconds: otherStart,
            counterpartVideoStartTimeMilliseconds: start,
            durationMilliseconds,
          });
        }
      }
    }

    for (const song of [primary, counterpart]) {
      if (!song || (source === "live" && videoMetaDataMap.get(song.id)?.artist)) continue;
      videoMetaDataMap.set(song.id, song);
      videoIdToAlbumMap.set(song.id, song.album);
    }
  }
}

export function getQueueVideoId(item?: QueueItem | null): string | undefined {
  return item ? primaryVideo(item)?.videoId : undefined;
}

export function getPrefetchSong(videoId: string, fallback?: QueueItem | null): VideoMetadata | undefined {
  if (fallback && !videoMetaDataMap.get(videoId)?.artist && primaryVideo(fallback)?.videoId === videoId) {
    cacheQueueItems([fallback], [], "live");
  }
  const song = videoMetaDataMap.get(videoId);
  if (song?.isVideo && song.counterpartVideoId) {
    return videoMetaDataMap.get(song.counterpartVideoId) ?? song;
  }
  return song;
}

let firstRequestMissedVideoId: string | null = null;

/**
 *
 * @param videoId
 * @param maxRetries
 * @param signal - AbortSignal to cancel polling
 * @return
 */
export function getLyrics(videoId: string, maxRetries = 250, signal?: AbortSignal): Promise<LyricsInfo> {
  if (videoIdToLyricsMap.has(videoId)) {
    return Promise.resolve(videoIdToLyricsMap.get(videoId)!);
  }

  if (signal?.aborted) {
    return Promise.resolve({ hasLyrics: false, lyrics: "", sourceText: "" });
  }

  let checkCount = 0;
  return new Promise(resolve => {
    const abortHandler = () => {
      clearInterval(checkInterval);
      resolve({ hasLyrics: false, lyrics: "", sourceText: "" });
    };
    const checkInterval = setInterval(() => {
      if (signal?.aborted) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        resolve({ hasLyrics: false, lyrics: "", sourceText: "" });
        return;
      }
      if (videoIdToLyricsMap.has(videoId)) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        resolve(videoIdToLyricsMap.get(videoId)!);
        return;
      }
      const metadata = videoMetaDataMap.get(videoId);
      if (metadata?.counterpartVideoId && videoIdToLyricsMap.has(metadata.counterpartVideoId)) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        resolve(videoIdToLyricsMap.get(metadata.counterpartVideoId)!);
        return;
      }
      if (checkCount > maxRetries) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        logCore("Failed to sniff lyrics");
        resolve({ hasLyrics: false, lyrics: "", sourceText: "" });
        return;
      }
      checkCount += 1;
    }, 20);

    signal?.addEventListener("abort", abortHandler, { once: true });
  });
}

/**
 *
 * @param videoId
 * @param maxCheckCount
 * @param signal - AbortSignal to cancel polling
 * @return
 */
export function getSongMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  if (videoMetaDataMap.has(videoId)) {
    return Promise.resolve(videoMetaDataMap.get(videoId)!);
  }

  if (signal?.aborted) {
    return Promise.resolve(null);
  }

  let checkCount = 0;
  return new Promise(resolve => {
    const abortHandler = () => {
      clearInterval(checkInterval);
      resolve(null);
    };
    const checkInterval = setInterval(() => {
      if (signal?.aborted) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        resolve(null);
        return;
      }
      const metadata = videoMetaDataMap.get(videoId);
      if (metadata) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        resolve(metadata);
        return;
      }
      if (checkCount > maxCheckCount) {
        clearInterval(checkInterval);
        signal?.removeEventListener("abort", abortHandler);
        logCore("Failed to find Segment Map for video");
        resolve(null);
        return;
      }
      checkCount += 1;
    }, 20);

    signal?.addEventListener("abort", abortHandler, { once: true });
  });
}

/**
 * Resolves the metadata whose thumbnail is the square album art. A music video's own thumbnail is a
 * 16:9 frame, so its audio counterpart is preferred whenever the queue exposes one.
 *
 * @param videoId
 * @param maxCheckCount
 * @param signal - AbortSignal to cancel polling
 * @return
 */
export async function getArtworkMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  const metadata = await getSongMetadata(videoId, maxCheckCount, signal);
  if (metadata?.isVideo && metadata.counterpartVideoId) {
    return getSongMetadata(metadata.counterpartVideoId, 10, signal);
  }
  return metadata;
}

/**
 * @param videoId
 * @param signal - AbortSignal to cancel polling
 * @return
 */
export async function getSongAlbum(videoId: string, signal?: AbortSignal): Promise<string | null | undefined> {
  for (let i = 0; i < 250; i++) {
    if (signal?.aborted) return undefined;
    if (videoIdToAlbumMap.has(videoId)) {
      return videoIdToAlbumMap.get(videoId);
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  logCore("Song album information didn't come in time for: ", videoId);
}

export function setupRequestSniffer(): () => void {
  let url = new URL(window.location.href);
  if (url.searchParams.has("v")) {
    firstRequestMissedVideoId = url.searchParams.get("v");
  }

  const handleSniffResponse = (event: Event): void => {
    if (!(event instanceof CustomEvent)) return;
    let { /** @type string */ url, requestJson, responseJson, localizedResponseJson } = event.detail;
    if (matchesPath(url, "/youtubei/v1/music/get_queue")) {
      cacheQueueItems(getQueueInserts(responseJson), getQueueInserts(localizedResponseJson ?? responseJson));
      return;
    }
    if (matchesPath(url, "/youtubei/v1/next")) {
      cacheQueueItems(
        getPlaylistPanelContents(responseJson),
        getPlaylistPanelContents(localizedResponseJson ?? responseJson)
      );

      const videoId = requestJson.videoId ?? responseJson.currentVideoEndpoint?.watchEndpoint?.videoId;
      if (!videoId) return;

      const album =
        responseJson?.playerOverlays?.playerOverlayRenderer?.browserMediaSession?.browserMediaSessionRenderer?.album
          ?.runs[0]?.text;
      if (album) {
        videoIdToAlbumMap.set(videoId, album);
        const counterpart = videoMetaDataMap.get(videoId)?.counterpartVideoId;
        if (counterpart) videoIdToAlbumMap.set(counterpart, album);
      } else if (!videoIdToAlbumMap.has(videoId)) {
        videoIdToAlbumMap.set(videoId, null);
      }

      let lyricsTab =
        responseJson.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer
          ?.tabs[1]?.tabRenderer;
      if (lyricsTab && lyricsTab.unselectable) {
        videoIdToLyricsMap.set(videoId, { hasLyrics: false, lyrics: "", sourceText: "" });
      } else if (lyricsTab) {
        let browseId = lyricsTab.endpoint?.browseEndpoint?.browseId;
        if (browseId) {
          browseIdToVideoIdMap.set(browseId, videoId);
        }
      }
    } else if (matchesPath(url, "/youtubei/v1/browse")) {
      let browseId = requestJson.browseId;
      let videoId = browseIdToVideoIdMap.get(browseId);

      if (browseId !== undefined && videoId === undefined && firstRequestMissedVideoId !== null) {
        // it is possible that we missed the first request, so let's just try it with this id
        videoId = firstRequestMissedVideoId;
      }

      if (videoId !== undefined) {
        let lyrics =
          responseJson.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer?.description
            ?.runs?.[0]?.text;
        let sourceText =
          responseJson.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer?.footer?.runs?.[0]
            ?.text;
        if (lyrics && sourceText) {
          videoIdToLyricsMap.set(videoId, { hasLyrics: true, lyrics, sourceText });
          if (videoId === firstRequestMissedVideoId) {
            browseIdToVideoIdMap.set(browseId, videoId);
            firstRequestMissedVideoId = null;
          }
        } else {
          videoIdToLyricsMap.set(videoId, { hasLyrics: false, lyrics: null, sourceText: null });
        }
      }
    }
  };

  document.addEventListener(RESPONSE_EVENT, handleSniffResponse);

  const requestReplay = (): void => {
    document.dispatchEvent(new Event(REQUEST_REPLAY_EVENT));
  };
  requestReplay();
  // Extension.js injects the MAIN and ISOLATED entries independently. The immediate request is
  // normally handled by the old or new interceptor; one retry covers the brief handoff between them.
  const replayRetry = window.setTimeout(requestReplay, REPLAY_RETRY_DELAY_MS);

  return () => {
    window.clearTimeout(replayRetry);
    document.removeEventListener(RESPONSE_EVENT, handleSniffResponse);
  };
}

function matchesPath(urlString: string, path: string) {
  try {
    let url = new URL(urlString);
    return url && url.pathname.startsWith(path) && url.origin === "https://music.youtube.com";
  } catch (_e) {
    return false;
  }
}
