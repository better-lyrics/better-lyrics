import type { QueueItem, VideoMetadata } from "@modules/lyrics/requestSniffer/NextResponse";
import {
  BROWSE_URL,
  NEXT_URL,
  parseQueue,
  parseShelf,
  QUEUE_URL,
  readQueueItem,
  REQUEST_REPLAY_EVENT,
  RESPONSE_EVENT,
} from "@modules/lyrics/requestSniffer/utils";

export type { SegmentMap, VideoMetadata } from "@modules/lyrics/requestSniffer/NextResponse";
export { getQueueVideoId } from "@modules/lyrics/requestSniffer/utils";

type LyricsInfo = ReturnType<typeof parseShelf>;
const unavailable: LyricsInfo = { hasLyrics: false, lyrics: "", sourceText: "" };

interface Shelf {
  id: string;
  users: number;
  result?: LyricsInfo;
}

interface Track {
  metadata?: VideoMetadata;
  sequence: number;
  overlay?: { album: string; sequence: number } | null;
  shelf?: Shelf | null;
  tabSequence?: number;
}

const tracks = new Map<string, Track>();
const shelves = new Map<string, Shelf>();
const readers = new Set<(cancel?: boolean) => void>();

function trackFor(videoId: string): Track {
  let track = tracks.get(videoId);
  if (!track) {
    track = { sequence: 0 };
    tracks.set(videoId, track);
  }
  return track;
}

// Paired audio and video tabs can share a shelf. Release old lyrics once
// the last track using that browse id gets a replacement.
function selectShelf(track: Track, id: string | null) {
  const prior = track.shelf;
  if (prior?.id === id) return prior;
  if (prior && --prior.users === 0) shelves.delete(prior.id);
  if (!id) {
    track.shelf = null;
    return;
  }
  let shelf = shelves.get(id);
  if (!shelf) {
    shelf = { id, users: 0 };
    shelves.set(id, shelf);
  }
  shelf.users++;
  track.shelf = shelf;
  return shelf;
}

function saveOverlay(track: Track, overlay: NonNullable<Track["overlay"]>): void {
  if (track.sequence <= overlay.sequence && (track.overlay?.sequence ?? 0) <= overlay.sequence) {
    track.overlay = overlay;
  }
}

// A continuation can supply rows without a tab, and a tab refresh can arrive
// before an older queue's English retry. Keep their response order independently.
function saveQueue(
  { videos, videoId, album, browseId, tabOnly }: ReturnType<typeof parseQueue> & { tabOnly?: boolean },
  sequence: number
): void {
  for (const video of videos) {
    const track = trackFor(video.id);
    if (track.sequence > sequence) continue;
    track.metadata = video;
    track.sequence = sequence;
    if (track.overlay) {
      if (track.overlay.sequence <= sequence) track.overlay = undefined;
      else if (video.counterpartVideoId) saveOverlay(trackFor(video.counterpartVideoId), track.overlay);
    }
  }
  if (!videoId) return;
  const track = trackFor(videoId);
  if (album) {
    const overlay = { album, sequence };
    saveOverlay(track, overlay);
    const counterpart = track.metadata?.counterpartVideoId;
    if (counterpart) saveOverlay(trackFor(counterpart), overlay);
  } else if (!tabOnly && !track.metadata && !track.overlay) {
    track.overlay = null;
  }
  if (browseId !== undefined && sequence >= (track.tabSequence ?? 0)) {
    track.tabSequence = sequence;
    selectShelf(track, browseId);
  }
}

function wakeReaders(): void {
  for (const read of readers) read();
}

export function getPrefetchSong(videoId: string, fallback?: QueueItem | null): VideoMetadata | undefined {
  const song = tracks.get(videoId)?.metadata;
  if (!fallback || song?.artist) return song;
  const videos: VideoMetadata[] = [];
  readQueueItem(fallback, videos);
  for (const video of videos) {
    const track = trackFor(video.id);
    if (track.metadata?.artist) continue;
    track.metadata = video;
  }
  wakeReaders();
  return tracks.get(videoId)?.metadata;
}

// Preserve the previous 20 ms retry budgets, but only recheck after a response
// or fallback has populated all its rows, counterpart links and album overrides.
function waitFor<T>(read: () => T | undefined, maxRetries: number, signal?: AbortSignal): Promise<T | undefined> {
  if (signal?.aborted) return Promise.resolve(undefined);
  const current = read();
  if (current !== undefined) return Promise.resolve(current);

  return new Promise(resolve => {
    const check = (cancel = false) => {
      const value = cancel ? undefined : read();
      if (value === undefined && !cancel) return;
      readers.delete(check);
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve(value);
    };
    const abort = () => check(true);
    const timer = setTimeout(abort, (maxRetries + 2) * 20);
    readers.add(check);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function lyricsFor(track?: Track): LyricsInfo | undefined {
  return track?.shelf === null ? unavailable : track?.shelf?.result;
}

export async function getLyrics(videoId: string, maxRetries = 250, signal?: AbortSignal): Promise<LyricsInfo> {
  const result = await waitFor(
    () => {
      const track = tracks.get(videoId);
      const other = track?.metadata?.counterpartVideoId;
      return lyricsFor(track) ?? (other ? lyricsFor(tracks.get(other)) : undefined);
    },
    maxRetries,
    signal
  );
  return result ?? unavailable;
}

export async function getSongMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  return (await waitFor(() => tracks.get(videoId)?.metadata, maxCheckCount, signal)) ?? null;
}

export async function getArtworkMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  const song = await getSongMetadata(videoId, maxCheckCount, signal);
  if (song?.isVideo && song.counterpartVideoId) return tracks.get(song.counterpartVideoId)?.metadata ?? song;
  return song;
}

export function getSongAlbum(videoId: string, signal?: AbortSignal): Promise<string | null | undefined> {
  return waitFor(
    () => {
      const track = tracks.get(videoId);
      if (track?.overlay) return track.overlay.album;
      return track?.metadata?.album ?? (track?.overlay === null ? null : undefined);
    },
    250,
    signal
  );
}

export function setupRequestSniffer(): () => void {
  let initialVideoId = new URL(window.location.href).searchParams.get("v");
  const handleResponse = (event: Event): void => {
    if (!(event instanceof CustomEvent)) return;
    const { url, requestJson, responseJson, queue, shelf } = event.detail ?? {};
    if (typeof url !== "string") return;
    // A previous MAIN script can still send raw responses during hot reload.
    if (url.startsWith(NEXT_URL) || url.startsWith(QUEUE_URL)) {
      if (!queue && !responseJson) return;
      const result = queue ?? parseQueue(requestJson?.videoId, responseJson, event.detail.localizedResponseJson);
      if (!Array.isArray(result.videos)) return;
      // A partial /next can arrive before this video's first lyrics tab.
      if (result.videoId && (result.videoId !== initialVideoId || result.browseId !== undefined)) initialVideoId = null;
      saveQueue(result, event.detail.sequence ?? 0);
      if (readers.size) queueMicrotask(wakeReaders);
    } else if (url.startsWith(BROWSE_URL)) {
      const browseId = event.detail.browseId ?? requestJson?.browseId;
      if (typeof browseId !== "string" || !browseId || (!shelf && !responseJson)) return;
      const result = shelf ?? parseShelf(responseJson);
      let tab = shelves.get(browseId);
      if (!tab && initialVideoId && !event.detail.awaitingQueue && result.hasLyrics) {
        tab = selectShelf(trackFor(initialVideoId), browseId);
        initialVideoId = null;
      }
      if (!tab) return;
      tab.result = result;
      wakeReaders();
    }
  };

  document.addEventListener(RESPONSE_EVENT, handleResponse);
  const requestReplay = () => document.dispatchEvent(new Event(REQUEST_REPLAY_EVENT, { cancelable: true }));
  // Retry only if MAIN didn't acknowledge the request during an extension.js handoff.
  const retry = requestReplay() ? window.setTimeout(requestReplay, 100) : undefined;

  return () => {
    window.clearTimeout(retry);
    document.removeEventListener(RESPONSE_EVENT, handleResponse);
    for (const read of readers) read(true);
  };
}
