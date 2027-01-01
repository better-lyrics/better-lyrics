import { testRtl } from "@braccato/core/text";
import { PLAYER_TIME_EVENT, PROVIDER_CONFIGS } from "@constants";
import { AppState, type PlayerDetails } from "@core/appState";
import { logCore, logError } from "@core/logger";
import { playbackTheme } from "@core/lyricsTheme/program";
import { getLocalStorage, getSyncStorage, STORE_THEME_PREFIX } from "@core/storage";
import {
  getArtworkMetadata,
  getPrefetchSong,
  getSongAlbum,
  type VideoMetadata,
} from "@modules/lyrics/requestSniffer/requestSniffer";
import { hasNoLyricsPlaceholder } from "@modules/lyrics/viewLyrics";
import { artworkCandidates, loadFirstArtwork } from "@modules/serialDisplay/artwork";
import { type ConnectionPhase, createConnection } from "@modules/serialDisplay/connection";
import { SERIAL_DISPLAY_DEFAULTS } from "@modules/serialDisplay/defaults";
import { buildLyricsBlock } from "@modules/serialDisplay/lyricsBlock";
import {
  type ArtworkWant,
  type DeviceCommand,
  encodeArtwork,
  encodeLyrics,
  encodeState,
  encodeTheme,
  encodeTrack,
  PONG_LINE,
  type WireLyrics,
} from "@modules/serialDisplay/protocol";
import type { DeviceInfo } from "@modules/serialDisplay/session";
import { resolveThemeTokens } from "@modules/serialDisplay/themeTokens";
import {
  getPlayerBar,
  getPlayerVideo,
  getVolume,
  isAdPlaying,
  observeVolume,
  seekTo,
  sendTransport,
  setVolume,
} from "@modules/ui/playerControls/playerBarControls";
import { interpolate, type PlaybackSnapshot, playbackSnapshot } from "@modules/ui/playerControls/playhead";

/**
 * Shows what is playing on an external display over the Web Serial API: this module is the glue
 * between the player and a connection that knows nothing of it. It decides what to send and when,
 * and carries out what the device asks for. The protocol is in docs/serial-display-protocol.md.
 */

/** The page's player answers this with a fresh `PLAYER_TIME_EVENT` before the dispatch returns. */
const PLAYER_TIME_REQUEST_EVENT = "blyrics-request-player-time";
/** How far the player may be from where the device believes it is before the device is told. */
const POSITION_TOLERANCE_MS = 300;
/** A device may have started the track over when told a duration again, so small corrections wait. */
const DURATION_TOLERANCE_MS = 1000;
/** The player bar takes a moment to show a volume it was just given. */
const VOLUME_SETTLE_MS = 500;
/** A theme can still be settling when its change is announced. */
const THEME_SETTLE_MS = 500;

interface Playback {
  readonly videoId: string;
  readonly title: string;
  readonly artist: string;
  readonly snapshot: PlaybackSnapshot;
  /** The player's own volume and mute, when it says. */
  readonly volume: number | null;
  readonly muted: boolean | null;
}

/** What the queue knows about a track beyond what the player reports. */
interface TrackDetails {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly thumbnailUrl?: string;
}

export interface SerialDisplayStatus {
  /** `off` when the browser has no Web Serial or the setting is off: there is no control to show. */
  readonly phase: "off" | ConnectionPhase;
  /** The name the connected device gave itself, which may be empty. */
  readonly device: string;
}

let enabled = false;
let statusListener: ((status: SerialDisplayStatus) => void) | null = null;

/** Listeners that only run while a device is connected, so the feature costs nothing otherwise. */
let watching: AbortController | null = null;
let stopVolumeObserver: (() => void) | null = null;
let watchedVideo: HTMLVideoElement | null = null;

let playback: Playback | null = null;
/** The track the device was last told about. */
let announced: string | null = null;
let details: TrackDetails | null = null;
let durationMs = 0;
let trackLine = "";
let sentState: { playing: boolean; rate: number; positionMs: number; at: number } | null = null;
let volumeTarget: { level: number; at: number } | null = null;

let syncQueued = false;
let lyricsSent = "";
/** Whether the page gave up on this track's lyrics. It retries on its own, so this is not final. */
let lyricsFailed = false;
let failureArmed = false;
let artworkSent = "";
let artworkJob: AbortController | null = null;
let themeSent = "";
let themeSeen: unknown = null;
let themeDirty = false;
let themeName: string | null = null;
/** Whether the name was looked up for this session. The first `theme` waits for it, to go out once. */
let themeNamed = false;

const connection = createConnection(
  { ready, ended, ping, command: runCommand, state, changed },
  {
    ports: () => navigator.serial,
    version: () => chrome.runtime.getManifest().version,
    log: message => logCore(message),
    fail: message => logError(message),
  }
);

function fail(what: string, error: unknown): void {
  logError(`Serial display: ${what}: ${error instanceof Error ? error.message : String(error)}`);
}

// -- Playback --------------------------

/** Asks the page's player for its position now. The answer arrives through `handlePlayerTime`. */
function refreshPlayback(): void {
  document.dispatchEvent(new Event(PLAYER_TIME_REQUEST_EVENT));
}

function hasDrifted(now: number): boolean {
  if (!playback || !sentState) return true;
  const { snapshot } = playback;
  if (snapshot.isPlaying !== sentState.playing || snapshot.playbackRate !== sentState.rate) return true;
  const expected = sentState.positionMs + (sentState.playing ? (now - sentState.at) * sentState.rate : 0);
  return Math.abs(interpolate(snapshot, now) * 1000 - expected) > POSITION_TOLERANCE_MS;
}

/** Built when it is written, not when it was asked for, so the position is the one at that moment. */
function state(): string | null {
  if (!playback || playback.videoId !== announced) return null;
  const now = Date.now();
  const { snapshot } = playback;
  // An ad holds the song where it was.
  const advertising = isAdPlaying(document);
  const playing = snapshot.isPlaying && !advertising;
  const positionMs = (advertising ? snapshot.currentTimeS : interpolate(snapshot, now)) * 1000;
  sentState = { playing, rate: snapshot.playbackRate, positionMs, at: now };
  return encodeState({
    id: announced,
    playing,
    positionMs,
    rate: snapshot.playbackRate,
    volume: currentVolume(),
    muted: getPlayerVideo(document)?.muted ?? playback.muted,
  });
}

function requestState(): void {
  connection.queue.requestState();
  connection.flush();
}

/**
 * The bar's slider is read first, as everywhere else in the extension. The newer player bar has no
 * such slider, and there the player's own report stands in.
 */
function currentVolume(): number | null {
  return getVolume(document) ?? playback?.volume ?? null;
}

// The player's report is only as new as its last snapshot, so a change asks for a fresh one first.
function onVolumeChange(): void {
  refreshPlayback();
  requestState();
}

// The player bar and the video element can both arrive, or be replaced, after the session starts.
function watchVolume(): void {
  if (!watching) return;
  if (!stopVolumeObserver && getPlayerBar(document)) stopVolumeObserver = observeVolume(document, onVolumeChange);
  const video = getPlayerVideo(document);
  if (video === watchedVideo) return;
  watchedVideo?.removeEventListener("volumechange", onVolumeChange);
  watchedVideo = video;
  video?.addEventListener("volumechange", onVolumeChange, { signal: watching.signal });
}

// -- Track --------------------------

function sendTrack(): void {
  if (!playback) return;
  const reported = playback.snapshot.durationS * 1000;
  if (Math.abs(reported - durationMs) > DURATION_TOLERANCE_MS) durationMs = reported;
  const line = encodeTrack({
    id: playback.videoId,
    title: details?.title || playback.title,
    artist: details?.artist || playback.artist,
    album: details?.album,
    durationMs,
    artworkUrl: details?.thumbnailUrl,
  });
  if (line === trackLine) return;
  const again = trackLine !== "";
  trackLine = line;
  connection.queue.setTrack(playback.videoId, line);
  if (!again) return;
  // A device may start a track over when it hears of it twice, so what belongs to the track follows again.
  lyricsSent = "";
  artworkSent = "";
  connection.queue.requestState();
  publishSerialDisplay();
}

// The queue's entry carries the names as YouTube Music shows them, and for a video its song's cover.
function trackDetails(metadata: VideoMetadata, album: string | undefined): TrackDetails {
  return {
    title: metadata.displayTitle || metadata.title,
    artist: metadata.artist,
    album: album || metadata.album,
    thumbnailUrl: metadata.thumbnail?.url,
  };
}

/** What the queue already holds for a track, without waiting: usually everything. */
function knownDetails(id: string): TrackDetails | null {
  const entry = getPrefetchSong(id);
  const song = entry?.isVideo && entry.counterpartVideoId ? getPrefetchSong(entry.counterpartVideoId) : undefined;
  const metadata = song ?? entry;
  return metadata ? trackDetails(metadata, undefined) : null;
}

function describeTrack(id: string): void {
  const signal = watching?.signal;
  const update = (next: TrackDetails): void => {
    if (announced !== id || !connection.device()) return;
    details = next;
    sendTrack();
    publishSerialDisplay();
    connection.flush();
  };
  getArtworkMetadata(id, 250, signal)
    .then(metadata => update(metadata ? trackDetails(metadata, details?.album) : { ...details }))
    .catch(error => fail("could not read the track's details", error));
  getSongAlbum(id, signal)
    .then(album => {
      if (album) update({ ...details, album });
    })
    .catch(error => fail("could not read the track's album", error));
}

function announceTrack(id: string): void {
  announced = id;
  details = knownDetails(id);
  durationMs = 0;
  trackLine = "";
  sentState = null;
  volumeTarget = null;
  lyricsSent = "";
  lyricsFailed = false;
  failureArmed = false;
  artworkSent = "";
  artworkJob?.abort();
  sendTrack();
  connection.queue.requestState();
  describeTrack(id);
  publishSerialDisplay();
}

function reportPlayback(): void {
  if (!playback || !connection.device()) return;
  watchVolume();
  if (playback.videoId !== announced) {
    announceTrack(playback.videoId);
  } else {
    sendTrack();
    if (hasDrifted(Date.now())) connection.queue.requestState();
  }
  connection.flush();
}

// Listens ahead of the page's own listener: that one retries a failed lookup and clears the failure as it does.
function handlePlayerTime(event: Event): void {
  try {
    const detail = (event as CustomEvent<PlayerDetails | null>).detail;
    if (!detail?.videoId || isAdPlaying(document)) return;
    if (detail.videoId !== playback?.videoId) {
      failureArmed = false;
    } else if (!AppState.lyricInjectionFailed) {
      failureArmed = true;
    } else if (failureArmed && !lyricsFailed) {
      lyricsFailed = true;
      publishSerialDisplay();
    }
    playback = {
      videoId: detail.videoId,
      title: detail.song,
      artist: detail.artist,
      snapshot: playbackSnapshot(detail),
      volume: typeof detail.volume === "number" && Number.isFinite(detail.volume) ? detail.volume : null,
      muted: typeof detail.muted === "boolean" ? detail.muted : null,
    };
    reportPlayback();
  } catch (error) {
    fail("could not follow the player", error);
  }
}

// -- Lyrics, artwork and theme --------------------------

function currentLyrics(id: string, words: boolean): WireLyrics {
  const data = AppState.lyricData;
  const lyrics = AppState.parsedLyrics?.lyrics;
  // Lyrics for the next song can be loaded before the player reaches it.
  if (data?.videoId !== id || !lyrics?.length) {
    return { status: lyricsFailed ? "error" : "loading", sync: "none", lines: [] };
  }
  lyricsFailed = false;
  if (hasNoLyricsPlaceholder()) return { status: "none", sync: "none", lines: [] };
  const trim = data.syncType === "richsync" ? AppState.richsyncOffsetTrim : AppState.lineOffsetTrim;
  return buildLyricsBlock(lyrics, AppState.lyricDecorations, {
    words,
    offsetMs: (AppState.globalLyricOffset + AppState.lyricOffset + trim) * 1000,
    trackDurationMs: durationMs,
    source: PROVIDER_CONFIGS.find(config => config.key === AppState.currentProviderKey)?.displayName,
    language: data.language ?? AppState.parsedLyrics?.language ?? undefined,
    isRtl: testRtl,
  });
}

// The side panel publishes for many reasons that leave the lines as they were, so only a block that
// reads differently goes out.
function syncLyrics(id: string, words: boolean): void {
  const lines = encodeLyrics(id, currentLyrics(id, words));
  const encoded = lines.join("\n");
  if (encoded === lyricsSent) return;
  lyricsSent = encoded;
  connection.queue.setLyrics(id, lines);
}

function syncArtwork(id: string, want: ArtworkWant): void {
  // Until the queue has answered there is no telling which cover is the right one.
  if (!details) return;
  const key = `${id} ${want.size} ${want.mime} ${details.thumbnailUrl ?? ""}`;
  if (key === artworkSent) return;
  artworkSent = key;
  artworkJob?.abort();
  const job = new AbortController();
  artworkJob = job;
  const urls = artworkCandidates(id, details.thumbnailUrl, want.size);
  loadFirstArtwork(urls, want, job.signal, (url, error) => fail(`could not load the cover from ${url}`, error))
    .then(image => {
      if (job.signal.aborted || announced !== id) return;
      connection.queue.setArtwork(id, encodeArtwork(id, want.mime, image));
      connection.flush();
    })
    .catch(error => {
      if (!job.signal.aborted) fail("could not prepare the cover", error);
    });
}

function syncTheme(): void {
  const tokens = resolveThemeTokens(document);
  // Right after the page loads the lyrics' styles may not be in yet. An empty theme would reset a
  // display to its defaults for a moment, so it waits for the next publish instead.
  if (Object.keys(tokens).length === 0) return;
  themeDirty = false;
  const line = encodeTheme(themeName, tokens);
  if (line === themeSent) return;
  themeSent = line;
  connection.queue.setTheme(line);
}

// A theme from the store is saved under its id. Its title is with the installed copy.
async function readThemeName(): Promise<string | null> {
  const stored = (await getSyncStorage<{ themeName?: string }>(["themeName"])).themeName;
  if (!stored?.startsWith(STORE_THEME_PREFIX)) return stored || null;
  const key = `storeTheme:${stored.slice(STORE_THEME_PREFIX.length)}`;
  return (await getLocalStorage<Record<string, { title?: string } | undefined>>([key]))[key]?.title || null;
}

async function refreshThemeName(): Promise<void> {
  let name = themeName;
  try {
    name = await readThemeName();
  } catch (error) {
    fail("could not read the theme's name", error);
  }
  if (themeNamed && name === themeName) return;
  themeName = name;
  themeNamed = true;
  themeDirty = true;
  publishSerialDisplay();
}

function syncContent(): void {
  const device = connection.device();
  if (!device) return;
  if (device.want.theme && themeNamed && themeDirty) syncTheme();
  if (playback && playback.videoId === announced) {
    // The page can move on to the next song's lyrics before the player reports that song. Until it
    // does, the track on the display keeps the lyrics it has.
    const movedOn = AppState.lastVideoId !== null && AppState.lastVideoId !== announced;
    if (device.want.lyrics !== "none" && !movedOn) syncLyrics(announced, device.want.lyrics === "words");
    if (device.want.artwork) syncArtwork(announced, device.want.artwork);
  }
  connection.flush();
}

/**
 * Called whenever what a second view shows may have changed. The work waits for the end of the
 * current task: an injection clears the old lines and installs the new ones in one go, and a device
 * should not be told "loading" in between.
 */
export function publishSerialDisplay(): void {
  if (!connection.device()) return;
  if (playbackTheme !== themeSeen) {
    themeSeen = playbackTheme;
    themeDirty = true;
    window.setTimeout(() => {
      themeDirty = true;
      publishSerialDisplay();
    }, THEME_SETTLE_MS);
  }
  if (syncQueued) return;
  syncQueued = true;
  queueMicrotask(() => {
    syncQueued = false;
    try {
      syncContent();
    } catch (error) {
      fail("could not update the display", error);
    }
  });
}

// -- Session --------------------------

function forget(): void {
  playback = null;
  announced = null;
  details = null;
  durationMs = 0;
  trackLine = "";
  sentState = null;
  volumeTarget = null;
  lyricsSent = "";
  lyricsFailed = false;
  failureArmed = false;
  artworkSent = "";
  artworkJob?.abort();
  artworkJob = null;
  themeSent = "";
  themeSeen = null;
  themeNamed = false;
}

function onStorageChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area === "sync" && Object.hasOwn(changes, "themeName")) void refreshThemeName();
}

function ended(): void {
  watching?.abort();
  watching = null;
  stopVolumeObserver?.();
  stopVolumeObserver = null;
  watchedVideo = null;
  forget();
  chrome.storage.onChanged.removeListener(onStorageChanged);
}

function ready(device: DeviceInfo): void {
  ended();
  watching = new AbortController();
  document.addEventListener(PLAYER_TIME_EVENT, handlePlayerTime, { capture: true, signal: watching.signal });
  if (device.want.theme) {
    chrome.storage.onChanged.addListener(onStorageChanged);
    void refreshThemeName();
  }
  // As when the floating window opens: the lyrics may never have been loaded if their tab was closed.
  if (
    device.want.lyrics !== "none" &&
    (!AppState.areLyricsLoaded || AppState.lastLoadedVideoId !== AppState.lastVideoId)
  ) {
    AppState.queueLyricInjection = true;
  }
  refreshPlayback();
  publishSerialDisplay();
}

function ping(): void {
  refreshPlayback();
  if (playback && playback.videoId === announced) connection.queue.requestState(true);
  else connection.queue.pushControl(PONG_LINE);
}

function changed(): void {
  statusListener?.(serialDisplayStatus());
}

// -- Commands --------------------------

function setPlaying(playing: boolean): void {
  const video = getPlayerVideo(document);
  // The video element tells paused from buffering, which the player's own reports do not.
  if (video && video.paused === playing) sendTransport(document, "play-pause");
}

function changeVolume(command: Extract<DeviceCommand, { action: "volume" }>): void {
  const now = Date.now();
  // A turning knob sends its steps faster than the player bar shows them, so they add up here.
  if (!volumeTarget || now - volumeTarget.at >= VOLUME_SETTLE_MS) refreshPlayback();
  const current = volumeTarget && now - volumeTarget.at < VOLUME_SETTLE_MS ? volumeTarget.level : currentVolume();
  const wanted = command.value ?? (current === null ? null : current + (command.delta ?? 0));
  if (wanted === null) return;
  const level = Math.min(100, Math.max(0, Math.round(wanted)));
  volumeTarget = { level, at: now };
  setVolume(document, level);
}

function seek(command: Extract<DeviceCommand, { action: "seek" }>): void {
  if (!playback || isAdPlaying(document)) return;
  refreshPlayback();
  const { snapshot } = playback;
  const wanted = command.position ?? interpolate(snapshot, Date.now()) * 1000 + (command.delta ?? 0);
  const seconds = Math.min(snapshot.durationS, Math.max(0, wanted / 1000));
  if (!Number.isFinite(seconds)) return;
  const video = getPlayerVideo(document);
  // The page's seek also starts playback, so a paused player is moved through its video element instead.
  if (video?.paused) video.currentTime = seconds;
  else seekTo(document, seconds);
}

// What a command changes reaches the device as any change does: the player reports it and a `state` follows.
function runCommand(command: DeviceCommand): void {
  switch (command.action) {
    case "playPause":
      sendTransport(document, "play-pause");
      break;
    case "play":
    case "pause":
      setPlaying(command.action === "play");
      break;
    case "next":
    case "previous":
      sendTransport(document, command.action);
      break;
    case "volume":
      changeVolume(command);
      break;
    case "seek":
      seek(command);
      break;
  }
}

// -- Settings and the dock control --------------------------

export function applySerialDisplaySettings(isEnabled: boolean, baudRate: number): void {
  enabled = isEnabled && "serial" in navigator;
  const usable = Number.isInteger(baudRate) && baudRate > 0;
  connection.setBaudRate(usable ? baudRate : SERIAL_DISPLAY_DEFAULTS.serialDisplayBaudRate);
  connection.setActive(enabled);
}

export function disposeSerialDisplay(): void {
  enabled = false;
  statusListener = null;
  connection.setActive(false);
}

/** Whether a connected display needs lyrics loaded while the lyrics tab is not selected. */
export function isSerialDisplayWantingLyrics(): boolean {
  const device = connection.device();
  return device !== null && device.want.lyrics !== "none";
}

export function serialDisplayStatus(): SerialDisplayStatus {
  return { phase: enabled ? connection.phase() : "off", device: connection.device()?.name ?? "" };
}

/** One listener at a time: the dock rebuilds its controls, and only the newest button is on screen. */
export function onSerialDisplayStatus(listener: (status: SerialDisplayStatus) => void): void {
  statusListener = listener;
}

/** Asks for a port when nothing is connected, and disconnects otherwise. Must be called from a click. */
export function toggleSerialDisplay(): void {
  if (!enabled) return;
  if (connection.phase() === "idle") connection.choose();
  else connection.disconnect();
}
