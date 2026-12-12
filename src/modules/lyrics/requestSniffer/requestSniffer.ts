import type {
  LongBylineText,
  NextResponse,
  QueueItem,
  ThumbnailElement,
} from "@modules/lyrics/requestSniffer/NextResponse";
import { parseTime } from "./utils";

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
const videoMetadata = new Map<string, VideoMetadata>();
const videoIdToAlbumMap = new Map<string, string | null>();
const REQUEST_REPLAY_EVENT = "blyrics-request-sniff-replay";
const RESPONSE_EVENT = "blyrics-send-response";
const REPLAY_RETRY_DELAY_MS = 100;
const SNIFFER_POLL_MS = 20;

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
  const displayByline = localized?.longBylineText ?? localized?.shortBylineText ?? byline;
  const [artist, album] = extractByLineInfo(byline);
  return {
    id: video.videoId,
    title,
    artist,
    album,
    displayTitle: localized?.title?.runs?.[0]?.text ?? title,
    displayByline:
      (displayByline?.runs ?? [])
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

function cacheQueueItems(items: QueueItem[], localizedItems?: QueueItem[]): void {
  const localized = new Map<string, QueueVideo>();
  for (const item of localizedItems ?? []) {
    for (const video of [primaryVideo(item), counterpartVideo(item)]) {
      if (video) localized.set(video.videoId, video);
    }
  }

  for (const item of items) {
    const primary = primaryVideo(item);
    const counterpart = counterpartVideo(item);
    const segments = item.playlistPanelVideoWrapperRenderer?.counterpart?.[0]?.segmentMap?.segment;
    for (const video of [primary, counterpart]) {
      if (!video) continue;
      if (!localizedItems && videoMetadata.get(video.videoId)?.artist) continue;
      const reversed = video === counterpart;
      const other = reversed ? primary : counterpart;
      const song = readVideo(video, localized.get(video.videoId));
      if (!song) continue;
      song.counterpartVideoId = other?.videoId ?? null;
      if (other && segments) {
        song.segmentMap = {
          reversed,
          segment: segments.map(segment => ({
            primaryVideoStartTimeMilliseconds: Number(
              reversed ? segment.counterpartVideoStartTimeMilliseconds : segment.primaryVideoStartTimeMilliseconds
            ),
            counterpartVideoStartTimeMilliseconds: Number(
              reversed ? segment.primaryVideoStartTimeMilliseconds : segment.counterpartVideoStartTimeMilliseconds
            ),
            durationMilliseconds: Number(segment.durationMilliseconds),
          })),
        };
      }
      videoMetadata.set(song.id, song);
      videoIdToAlbumMap.set(song.id, song.album);
    }
  }
}

export function getQueueVideoId(item?: QueueItem | null): string | undefined {
  if (!item) return undefined;
  const primary = primaryVideo(item);
  if (!primary) return undefined;
  const thumbnail = primary.thumbnail?.thumbnails?.at(-1);
  return thumbnail && thumbnail.width !== thumbnail.height
    ? (counterpartVideo(item)?.videoId ?? primary.videoId)
    : primary.videoId;
}

export function getPrefetchSong(videoId: string, fallback?: QueueItem | null): VideoMetadata | undefined {
  if (fallback && !videoMetadata.get(videoId)?.artist) cacheQueueItems([fallback]);
  return videoMetadata.get(videoId);
}

let firstRequestMissedVideoId: string | null = null;

async function waitFor<T>(read: () => T | undefined, maxRetries: number, signal?: AbortSignal): Promise<T | undefined> {
  if (signal?.aborted) return undefined;
  const cached = read();
  if (cached !== undefined) return cached;

  return new Promise(resolve => {
    const finish = (result?: T) => {
      clearInterval(timer);
      signal?.removeEventListener("abort", abort);
      resolve(result);
    };
    const abort = () => finish();
    let retries = 0;
    const timer = setInterval(() => {
      const result = read();
      if (result !== undefined || retries++ > maxRetries) finish(result);
    }, SNIFFER_POLL_MS);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function getLyrics(videoId: string, maxRetries = 250, signal?: AbortSignal): Promise<LyricsInfo> {
  const result = await waitFor(
    () => {
      const other = videoMetadata.get(videoId)?.counterpartVideoId;
      return videoIdToLyricsMap.get(videoId) ?? (other ? videoIdToLyricsMap.get(other) : undefined);
    },
    maxRetries,
    signal
  );
  return result ?? { hasLyrics: false, lyrics: "", sourceText: "" };
}

export async function getSongMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  return (await waitFor(() => videoMetadata.get(videoId), maxCheckCount, signal)) ?? null;
}

export async function getArtworkMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  const song = await getSongMetadata(videoId, maxCheckCount, signal);
  if (song?.isVideo && song.counterpartVideoId) return videoMetadata.get(song.counterpartVideoId) ?? song;
  return song;
}

export function getSongAlbum(videoId: string, signal?: AbortSignal): Promise<string | null | undefined> {
  return waitFor(() => videoIdToAlbumMap.get(videoId), 250, signal);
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
        const counterpart = videoMetadata.get(videoId)?.counterpartVideoId;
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
