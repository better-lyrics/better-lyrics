/**
 * The wire format of the now-playing serial protocol, version 1, as the host speaks it. The
 * protocol is described in docs/serial-display-protocol.md. Everything here is pure: text in, text
 * out. Opening ports and reading the player live elsewhere.
 */

const PROTOCOL_VERSION = 1;

/** The protocol asks a sender to keep lines under 8 KiB. */
const MAX_LINE_BYTES = 8000;
/** No device message comes near this, so a longer line is noise. */
export const MAX_INCOMING_LINE_LENGTH = 16 * 1024;
/** Raw bytes per `artwork_chunk`, a multiple of three so every chunk but the last has no padding. */
const ARTWORK_CHUNK_BYTES = 3072;
const DEVICE_NAME_LENGTH = 64;
const OVERLONG_TEXT_LENGTH = 1024;

export const PONG_LINE = '{"type":"pong"}';
export const BYE_LINE = '{"type":"bye"}';

// -- Device to host --------------------------

type LyricsWant = "words" | "lines" | "none";

export interface ArtworkWant {
  /** Longest edge in pixels. */
  readonly size: number;
  readonly mime: string;
}

export interface DeviceWant {
  readonly lyrics: LyricsWant;
  readonly artwork: ArtworkWant | null;
  readonly theme: boolean;
}

const SIMPLE_ACTIONS = ["playPause", "play", "pause", "next", "previous"] as const;

export type DeviceCommand =
  | { readonly action: (typeof SIMPLE_ACTIONS)[number] }
  | { readonly action: "volume"; readonly value?: number; readonly delta?: number }
  | { readonly action: "seek"; readonly position?: number; readonly delta?: number };

export type DeviceMessage =
  | {
      readonly type: "hello";
      readonly device: string;
      readonly firmware: string;
      /** Null in an unsolicited hello: the device just started and knows nothing. */
      readonly session: string | null;
      readonly want: DeviceWant;
    }
  | { readonly type: "ping" }
  | { readonly type: "command"; readonly command: DeviceCommand };

const DEFAULT_ARTWORK: ArtworkWant = { size: 480, mime: "image/jpeg" };
const ARTWORK_SIZE_MIN = 16;
const ARTWORK_SIZE_MAX = 2048;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function resolveArtworkWant(raw: unknown): ArtworkWant | null {
  if (raw === true) return DEFAULT_ARTWORK;
  if (!isRecord(raw)) return null;
  const size = isFiniteNumber(raw.size)
    ? Math.min(ARTWORK_SIZE_MAX, Math.max(ARTWORK_SIZE_MIN, Math.round(raw.size)))
    : DEFAULT_ARTWORK.size;
  const mime =
    typeof raw.mime === "string" && /^image\/[a-z0-9.+-]+$/i.test(raw.mime)
      ? raw.mime.toLowerCase()
      : DEFAULT_ARTWORK.mime;
  return { size, mime };
}

/** Fills in the protocol's defaults for whatever a device's `want` leaves out or gets wrong. */
export function resolveWant(raw: unknown): DeviceWant {
  const want = isRecord(raw) ? raw : {};
  return {
    lyrics: want.lyrics === "words" || want.lyrics === "none" ? want.lyrics : "lines",
    artwork: resolveArtworkWant(want.artwork),
    theme: want.theme === true,
  };
}

function parseCommand(raw: Record<string, unknown>): DeviceCommand | null {
  const action = raw.action;
  if (action === "volume") {
    if (isFiniteNumber(raw.value)) return { action, value: raw.value };
    return isFiniteNumber(raw.delta) ? { action, delta: raw.delta } : null;
  }
  if (action === "seek") {
    if (isFiniteNumber(raw.position)) return { action, position: raw.position };
    return isFiniteNumber(raw.delta) ? { action, delta: raw.delta } : null;
  }
  const simple = SIMPLE_ACTIONS.find(candidate => candidate === action);
  return simple ? { action: simple } : null;
}

/**
 * Reads one line from the device. Null for everything the protocol tells a receiver to skip: empty
 * lines, lines that are not a JSON object, unknown message types and malformed commands.
 */
export function parseDeviceLine(line: string): DeviceMessage | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    // Boot chatter and half a line after a reconnect are ordinary on a serial port.
    return null;
  }
  if (!isRecord(raw)) return null;
  if (raw.type === "ping") return { type: "ping" };
  if (raw.type === "hello") {
    return {
      type: "hello",
      device: text(raw.device, DEVICE_NAME_LENGTH),
      firmware: text(raw.firmware, DEVICE_NAME_LENGTH),
      session: typeof raw.session === "string" && raw.session !== "" ? raw.session : null,
      want: resolveWant(raw.want),
    };
  }
  if (raw.type === "command") {
    const command = parseCommand(raw);
    return command && { type: "command", command };
  }
  return null;
}

/**
 * Cuts incoming text into lines. A line longer than `maxLength` is dropped as it arrives, so a
 * device that never sends a line break cannot grow the buffer.
 */
export function createLineSplitter(maxLength: number): (chunk: string) => string[] {
  let pending = "";
  let overflowing = false;
  return chunk => {
    const lines: string[] = [];
    let from = 0;
    for (let end = chunk.indexOf("\n"); end !== -1; end = chunk.indexOf("\n", from)) {
      const line = pending + chunk.slice(from, end);
      if (!overflowing && line.length <= maxLength) lines.push(line);
      pending = "";
      overflowing = false;
      from = end + 1;
    }
    if (!overflowing) pending += chunk.slice(from);
    if (pending.length > maxLength) {
      pending = "";
      overflowing = true;
    }
    return lines;
  };
}

// -- Host to device --------------------------

export interface TrackInfo {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly album?: string;
  readonly durationMs: number;
  readonly artworkUrl?: string;
}

export interface PlaybackState {
  readonly id: string;
  /** False while paused or buffering. */
  readonly playing: boolean;
  readonly positionMs: number;
  readonly rate: number;
  readonly volume: number | null;
  readonly muted: boolean | null;
}

type LyricsStatus = "loading" | "ok" | "none" | "error";
export type LyricsSync = "word" | "line" | "none";
/**
 * Start, duration and text with its trailing space. A fourth element marks a background vocal and
 * says which of the line's background groups it is in, counted from 1.
 */
export type WireWord = readonly [number, number, string] | readonly [number, number, string, number];

export interface WireLine {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly words?: readonly WireWord[];
  readonly translation?: string;
  readonly romanization?: string;
  readonly agent?: string;
  readonly background?: boolean;
  readonly instrumental?: boolean;
  readonly rtl?: boolean;
}

export interface WireLyrics {
  readonly status: LyricsStatus;
  readonly sync: LyricsSync;
  readonly lines: readonly WireLine[];
  readonly source?: string;
  readonly language?: string;
  readonly rtl?: boolean;
}

export interface ArtworkImage {
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

const utf8 = new TextEncoder();

function fits(line: string): boolean {
  return line.length * 3 <= MAX_LINE_BYTES || utf8.encode(line).length <= MAX_LINE_BYTES;
}

function wholeMs(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

export function encodeHello(app: string, version: string, session: string): string {
  return JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION, app, version, session });
}

export function encodeTrack(track: TrackInfo): string {
  return JSON.stringify({
    type: "track",
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album || undefined,
    duration: wholeMs(track.durationMs),
    artworkUrl: track.artworkUrl || undefined,
  });
}

export function encodeState(state: PlaybackState): string {
  return JSON.stringify({
    type: "state",
    id: state.id,
    playing: state.playing,
    position: wholeMs(state.positionMs),
    rate: Number.isFinite(state.rate) && state.rate > 0 ? Math.round(state.rate * 1000) / 1000 : 1,
    volume: state.volume === null ? undefined : Math.min(100, Math.max(0, Math.round(state.volume))),
    muted: state.muted ?? undefined,
  });
}

// A line the protocol's size limit cannot carry loses what a display can do without, in that order.
function encodeLine(index: number, line: WireLine): string {
  const message = {
    type: "line",
    index,
    start: wholeMs(line.start),
    end: wholeMs(line.end),
    text: line.text,
    words: line.words,
    translation: line.translation,
    romanization: line.romanization,
    agent: line.agent,
    background: line.background || undefined,
    instrumental: line.instrumental || undefined,
    rtl: line.rtl,
  };
  for (const optional of ["words", "romanization", "translation"] as const) {
    const encoded = JSON.stringify(message);
    if (fits(encoded)) return encoded;
    message[optional] = undefined;
  }
  const encoded = JSON.stringify(message);
  if (fits(encoded)) return encoded;
  message.text = message.text.slice(0, OVERLONG_TEXT_LENGTH);
  return JSON.stringify(message);
}

/** The whole block: the header, then for `ok` one message per line and the closing `lyrics_end`. */
export function encodeLyrics(id: string, lyrics: WireLyrics): string[] {
  const lines = lyrics.status === "ok" ? lyrics.lines : [];
  const header = JSON.stringify({
    type: "lyrics",
    id,
    status: lyrics.status,
    sync: lines.length > 0 ? lyrics.sync : "none",
    count: lines.length,
    source: lyrics.source || undefined,
    language: lyrics.language || undefined,
    rtl: lyrics.rtl || undefined,
  });
  if (lyrics.status !== "ok") return [header];
  return [header, ...lines.map((line, index) => encodeLine(index, line)), JSON.stringify({ type: "lyrics_end", id })];
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The header and its chunks. A null image is the protocol's "this track has no artwork". */
export function encodeArtwork(id: string, mime: string, image: ArtworkImage | null): string[] {
  if (!image || image.bytes.length === 0) return [JSON.stringify({ type: "artwork", id, mime, size: 0, chunks: 0 })];
  const chunks = Math.ceil(image.bytes.length / ARTWORK_CHUNK_BYTES);
  const messages = [
    JSON.stringify({
      type: "artwork",
      id,
      mime: image.mime,
      width: image.width,
      height: image.height,
      size: image.bytes.length,
      chunks,
    }),
  ];
  for (let seq = 0; seq < chunks; seq++) {
    const data = toBase64(image.bytes.subarray(seq * ARTWORK_CHUNK_BYTES, (seq + 1) * ARTWORK_CHUNK_BYTES));
    messages.push(JSON.stringify({ type: "artwork_chunk", seq, data }));
  }
  return messages;
}

export function encodeTheme(name: string | null, vars: Readonly<Record<string, string>>): string {
  return JSON.stringify({ type: "theme", name: name || undefined, vars });
}
