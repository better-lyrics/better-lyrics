import type {
  BrowseResponse,
  NextResponse,
  QueueItem,
  QueueVideo,
  ThumbnailElement,
  VideoMetadata,
} from "@modules/lyrics/requestSniffer/NextResponse";

const API = "https://music.youtube.com/youtubei/v1/";
export const NEXT_URL = API + "next";
export const BROWSE_URL = API + "browse";
export const QUEUE_URL = API + "music/get_queue";
export const REQUEST_REPLAY_EVENT = "blyrics-request-sniff-replay";
export const RESPONSE_EVENT = "blyrics-send-response";

function tabs(response?: NextResponse) {
  return response?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer
    ?.tabs;
}

function queueItems(response: NextResponse) {
  return (
    response.queueDatas?.map(entry => entry.content) ??
    tabs(response)?.[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents ??
    response.continuationContents?.playlistPanelContinuation?.contents ??
    response.onResponseReceivedEndpoints?.[0]?.queueUpdateCommand?.inlineContents?.playlistPanelRenderer?.contents
  );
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

export function getQueueVideoId(item?: QueueItem | null): string | undefined {
  if (!item) return;
  const primary = primaryVideo(item);
  const thumbnail = primary?.thumbnail?.thumbnails?.at(-1);
  if (thumbnail && thumbnail.width !== thumbnail.height) return counterpartVideo(item)?.videoId ?? primary?.videoId;
  return primary?.videoId;
}

// Queue durations are base 60, with either dots or colons between components.
// Ignore directional marks without allocating intermediate strings for every row.
function durationMs(time?: string | number): number {
  if (!time) return 0;
  if (typeof time === "number") return time;
  let total = 0;
  let value = -1;
  let separators = 0;
  for (let i = 0; i < time.length; i++) {
    const digit = time.charCodeAt(i) - 48;
    if (digit >= 0 && digit <= 9) {
      value = value < 0 ? digit : value * 10 + digit;
    } else if (time[i] === ":" || time[i] === ".") {
      if (value < 0 || ++separators > 2) return 0;
      total = total * 60 + value;
      value = -1;
    }
  }
  return value < 0 ? 0 : (total * 60 + value) * 1000;
}

function artwork({ url, width, height }: ThumbnailElement): ThumbnailElement {
  return { url, width, height };
}

function readVideo(video: QueueVideo, localized?: QueueVideo): VideoMetadata | undefined {
  const title = video.title?.runs?.[0]?.text;
  const thumbnails = video.thumbnail?.thumbnails;
  const thumbnail = thumbnails?.at(-1);
  if (!video.videoId || !title || !thumbnails || !thumbnail) return;

  let byline = "";
  let artist = "";
  let album = "";
  let separator = -1;
  const original = video.longBylineText ?? video.shortBylineText;
  for (const run of original?.runs ?? []) {
    const browse = run.navigationEndpoint?.browseEndpoint;
    const pageType = browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
    if (pageType === "MUSIC_PAGE_TYPE_ALBUM") album = run.text;
    else if (browse) artist += artist ? ", " + run.text : run.text;
    if (separator < 0 && !artist && run.text.trim() === "•") separator = byline.length;
    byline += run.text;
  }
  if (!artist) artist = (separator < 0 ? byline : byline.slice(0, separator)).trim();

  const display = localized?.longBylineText ?? localized?.shortBylineText;
  if (display) {
    byline = "";
    for (const run of display.runs ?? []) byline += run.text;
  }

  return {
    id: video.videoId,
    title,
    artist,
    album,
    displayTitle: localized?.title?.runs?.[0]?.text ?? title,
    displayByline: byline.trim() || artist,
    isVideo: thumbnail.height !== thumbnail.width,
    durationMs: durationMs(video.lengthText?.runs?.[0]?.text),
    thumbnail: artwork(thumbnail),
    smallThumbnail: artwork(thumbnails[0] ?? thumbnail),
    counterpartVideoId: null,
    segmentMap: null,
  };
}

export function readQueueItem(item: QueueItem, videos: VideoMetadata[], localized?: Map<string, QueueVideo>): void {
  const primary = primaryVideo(item);
  const counterpart = counterpartVideo(item);
  const song = primary && readVideo(primary, localized?.get(primary.videoId));
  const other = counterpart && readVideo(counterpart, localized?.get(counterpart.videoId));
  if (song) {
    song.counterpartVideoId = counterpart?.videoId ?? null;
    videos.push(song);
  }
  if (other) {
    other.counterpartVideoId = primary?.videoId ?? null;
    videos.push(other);
  }

  const segments = item.playlistPanelVideoWrapperRenderer?.counterpart?.[0]?.segmentMap?.segment;
  if (!segments || !primary || !counterpart) return;
  if (song) song.segmentMap = { reversed: false, segment: [] };
  if (other) other.segmentMap = { reversed: true, segment: [] };
  for (const segment of segments) {
    const from = Number(segment.primaryVideoStartTimeMilliseconds);
    const to = Number(segment.counterpartVideoStartTimeMilliseconds);
    const durationMilliseconds = Number(segment.durationMilliseconds);
    song?.segmentMap?.segment.push({
      primaryVideoStartTimeMilliseconds: from,
      counterpartVideoStartTimeMilliseconds: to,
      durationMilliseconds,
    });
    other?.segmentMap?.segment.push({
      primaryVideoStartTimeMilliseconds: to,
      counterpartVideoStartTimeMilliseconds: from,
      durationMilliseconds,
    });
  }
}

function indexLocalized(items: NonNullable<ReturnType<typeof queueItems>>) {
  const localized = new Map<string, QueueVideo>();
  for (const item of items) {
    if (!item) continue;
    const primary = primaryVideo(item);
    const counterpart = counterpartVideo(item);
    if (primary) localized.set(primary.videoId, primary);
    if (counterpart) localized.set(counterpart.videoId, counterpart);
  }
  return localized;
}

// The native lyrics belong to the localized tab, even during an English metadata retry.
export function queueTab(requestedId: string | undefined, local: NextResponse) {
  const videoId = requestedId ?? local.currentVideoEndpoint?.watchEndpoint?.videoId;
  const tab = tabs(local)?.[1]?.tabRenderer;
  const browseId = tab?.unselectable ? null : tab?.endpoint?.browseEndpoint?.browseId;
  if (videoId && browseId !== undefined) return { videoId, browseId, videos: [], album: undefined, tabOnly: true };
}

export function parseQueue(requestedId: string | undefined, response: NextResponse, localized?: NextResponse) {
  const current = response.currentVideoEndpoint?.watchEndpoint?.videoId;
  const videoId = response.queueDatas
    ? undefined
    : (requestedId ?? localized?.currentVideoEndpoint?.watchEndpoint?.videoId ?? current);
  // A playlist may start with a different track when fetched again in English.
  if (localized && current && videoId && videoId !== current) {
    response = localized;
    localized = undefined;
  }

  const items = queueItems(response);
  const localItems = localized && queueItems(localized);
  const translated = items?.length && localItems?.length ? indexLocalized(localItems) : undefined;
  const videos: VideoMetadata[] = [];
  for (const item of (items?.length ? items : localItems) ?? []) {
    if (item) readQueueItem(item, videos, translated);
  }

  // The page requests the localized lyrics tab, whose id can differ from the English one.
  const tab = tabs(localized)?.[1]?.tabRenderer ?? tabs(response)?.[1]?.tabRenderer;
  const browseId = tab?.unselectable ? null : tab?.endpoint?.browseEndpoint?.browseId;
  const album =
    response.playerOverlays?.playerOverlayRenderer?.browserMediaSession?.browserMediaSessionRenderer?.album?.runs?.[0]
      ?.text;
  return { videoId, videos, browseId, album };
}

export function parseShelf(response: BrowseResponse) {
  const shelf = response.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer;
  const lyrics = shelf?.description?.runs?.[0]?.text;
  const sourceText = shelf?.footer?.runs?.[0]?.text;
  return lyrics && sourceText
    ? { hasLyrics: true, lyrics, sourceText }
    : { hasLyrics: false, lyrics: null, sourceText: null };
}
