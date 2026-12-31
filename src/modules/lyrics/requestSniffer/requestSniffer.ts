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
  album?: string | null;
  albumSequence: number;
  fromOverlay?: boolean;
  shelf?: Shelf | null;
  tabSequence?: number;
}

const tracks = new Map<string, Track>();
const shelves = new Map<string, Shelf>();
const readers = new Map<(cancel?: boolean) => void, string>();
const TRACK_LIMIT = 256;
let currentId: string | undefined;
let currentSequence = -1;
let prefetchId: string | undefined;
type QueuePage = { sequence: number; ids: string[] };
let playlist: QueuePage | undefined;
let page: QueuePage | undefined;

// Keep the active playlist and latest continuation, as the replay cache does.
// A pending lyrics read needs both the tab and its paired audio/video tab.
function trimHistory() {
  if (tracks.size <= TRACK_LIMIT) return;
  const keep = new Set(readers.values());
  for (const id of playlist?.ids ?? []) keep.add(id);
  if (page !== playlist) for (const id of page?.ids ?? []) keep.add(id);
  if (currentId) keep.add(currentId);
  if (prefetchId) keep.add(prefetchId);
  for (const id of keep) {
    const paired = tracks.get(id)?.metadata?.counterpartVideoId;
    if (paired) keep.add(paired);
  }
  for (const [id, track] of tracks) {
    if (keep.has(id)) continue;
    selectShelf(track, null);
    tracks.delete(id);
    if (tracks.size <= TRACK_LIMIT) break;
  }
}

function trackFor(videoId: string): Track {
  let track = tracks.get(videoId);
  if (!track) {
    track = { sequence: 0, albumSequence: 0 };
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

// A continuation can update the row without supplying an album or a lyrics
// tab. Each field follows the last response that actually supplied it.
function saveAlbum(track: Track, album: string, sequence: number, fromOverlay = false): void {
  if (!album || sequence < track.albumSequence) return;
  track.album = album;
  track.albumSequence = sequence;
  track.fromOverlay = fromOverlay;
}

function saveQueue(
  { videos, videoId, album, browseId, tabOnly }: ReturnType<typeof parseQueue> & { tabOnly?: boolean },
  sequence: number
): void {
  if (videos.length) {
    const incoming = { sequence, ids: videos.map(video => video.id) };
    if (!page || sequence >= page.sequence) page = incoming;
    if (
      videoId &&
      (!playlist || sequence >= playlist.sequence) &&
      (browseId !== undefined || incoming.ids.includes(videoId))
    ) {
      playlist = incoming;
    }
  }
  for (const video of videos) {
    const track = trackFor(video.id);
    saveAlbum(track, video.album, sequence);
    if (track.sequence > sequence) continue;
    track.metadata = video;
    track.sequence = sequence;
    track.album ??= "";
    if (track.fromOverlay && track.album && video.counterpartVideoId) {
      saveAlbum(trackFor(video.counterpartVideoId), track.album, track.albumSequence, true);
    }
  }
  if (!videoId) return;
  if (sequence >= currentSequence) {
    currentId = videoId;
    currentSequence = sequence;
  }
  const track = trackFor(videoId);
  if (album) {
    saveAlbum(track, album, sequence, true);
    const counterpart = track.metadata?.counterpartVideoId;
    if (counterpart) saveAlbum(trackFor(counterpart), album, sequence, true);
  } else if (!tabOnly) {
    track.album ??= null;
  }
  if (browseId !== undefined && sequence >= (track.tabSequence ?? 0)) {
    track.tabSequence = sequence;
    selectShelf(track, browseId);
  }
}

function wakeReaders(): void {
  for (const read of readers.keys()) read();
}

export function getPrefetchSong(videoId: string, fallback?: QueueItem | null): VideoMetadata | undefined {
  prefetchId = videoId;
  const song = tracks.get(videoId)?.metadata;
  if (!fallback || song?.artist) return song;
  const videos: VideoMetadata[] = [];
  readQueueItem(fallback, videos);
  for (const video of videos) {
    const track = trackFor(video.id);
    if (track.metadata?.artist) continue;
    track.metadata = video;
    track.album ||= video.album;
  }
  trimHistory();
  wakeReaders();
  return tracks.get(videoId)?.metadata;
}

// Preserve the previous 20 ms retry budgets, but only recheck after a response
// or fallback has populated all its rows, counterpart links and album overrides.
function waitFor<T>(
  videoId: string,
  read: () => T | undefined,
  maxRetries: number,
  signal?: AbortSignal,
  onSlow?: () => void,
  startTimeout?: Promise<void>
): Promise<T | undefined> {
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
    // The active song can show a fallback and keep waiting until the next song aborts the read.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      if (readers.has(check)) timer = setTimeout(onSlow ?? abort, (maxRetries + 2) * 20);
    };
    readers.set(check, videoId);
    if (startTimeout) void startTimeout.then(arm);
    else arm();
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function lyricsFor(track?: Track): LyricsInfo | undefined {
  return track?.shelf === null ? unavailable : track?.shelf?.result;
}

export async function getLyrics(
  videoId: string,
  maxRetries = 250,
  signal?: AbortSignal,
  whenPlaying?: Promise<void>
): Promise<LyricsInfo> {
  const result = await waitFor(
    videoId,
    () => {
      const track = tracks.get(videoId);
      const other = track?.metadata?.counterpartVideoId;
      return lyricsFor(track) ?? (other ? lyricsFor(tracks.get(other)) : undefined);
    },
    maxRetries,
    signal,
    undefined,
    whenPlaying
  );
  return result ?? unavailable;
}

export async function getSongMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal
): Promise<VideoMetadata | null> {
  return (await waitFor(videoId, () => tracks.get(videoId)?.metadata, maxCheckCount, signal)) ?? null;
}

export async function getArtworkMetadata(
  videoId: string,
  maxCheckCount = 250,
  signal?: AbortSignal,
  onSlow?: () => void
): Promise<VideoMetadata | null> {
  const song = await waitFor(videoId, () => tracks.get(videoId)?.metadata, maxCheckCount, signal, onSlow);
  if (song?.isVideo && song.counterpartVideoId) return tracks.get(song.counterpartVideoId)?.metadata ?? song;
  return song ?? null;
}

export function getSongAlbum(videoId: string, signal?: AbortSignal): Promise<string | null | undefined> {
  return waitFor(videoId, () => tracks.get(videoId)?.album, 250, signal);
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
      trimHistory();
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
    for (const read of readers.keys()) read(true);
    tracks.clear();
    shelves.clear();
    currentId = prefetchId = undefined;
    currentSequence = -1;
    playlist = page = undefined;
  };
}
