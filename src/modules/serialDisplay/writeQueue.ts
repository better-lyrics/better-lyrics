/** A `state` costs one token. Tokens come back at this pace, so ten a second is the sustained limit. */
const STATE_INTERVAL_MS = 100;
/** Lets a seek's two reports (stalled, then playing again) out back to back. */
const STATE_BURST = 2;
const CONTROL_LIMIT = 8;

type QueueStep =
  | { readonly kind: "line"; readonly line: string }
  /** Time to report playback. The caller builds the message now, so its position is current. */
  | { readonly kind: "state" }
  /** Only a `state` held back by the rate limit is left. */
  | { readonly kind: "wait"; readonly ms: number };

export interface WriteQueue {
  /** Drops everything unsent: the port closed or the session started over. */
  clear(): void;
  /** `hello`, `pong` and `bye` go out ahead of everything else, in order. */
  pushControl(line: string): void;
  /** A `track` for another id also drops the lyrics and artwork still queued for the previous one. */
  setTrack(id: string, line: string): void;
  /** Asks for a `state`. `urgent` answers a ping, which the rate limit may not hold back. */
  requestState(urgent?: boolean): void;
  setTheme(line: string): void;
  /** Replaces the block still in the queue, sent or not. Ignored unless `id` is the queued track. */
  setLyrics(id: string, lines: readonly string[]): void;
  setArtwork(id: string, lines: readonly string[]): void;
  /** What to write next, or null when there is nothing. Highest priority first. */
  next(now: number): QueueStep | null;
}

/**
 * What is waiting to be written, one slot per kind of message rather than a list, so it cannot grow
 * while a slow device takes its time: a newer message replaces the unsent older one of its kind.
 */
export function createWriteQueue(): WriteQueue {
  let control: string[] = [];
  let trackId: string | null = null;
  let track: string | null = null;
  let stateWanted = false;
  let stateUrgent = false;
  let tokens = STATE_BURST;
  let refilledAt = 0;
  let theme: string | null = null;
  let lyrics: readonly string[] = [];
  let lyricsAt = 0;
  let artwork: readonly string[] = [];
  let artworkAt = 0;

  function clear(): void {
    control = [];
    track = null;
    trackId = null;
    stateWanted = false;
    stateUrgent = false;
    tokens = STATE_BURST;
    theme = null;
    lyrics = [];
    lyricsAt = 0;
    artwork = [];
    artworkAt = 0;
  }

  function takeState(now: number): boolean {
    tokens = Math.min(STATE_BURST, tokens + Math.max(0, now - refilledAt) / STATE_INTERVAL_MS);
    refilledAt = now;
    if (tokens < (stateUrgent ? 0 : 1)) return false;
    tokens -= 1;
    stateWanted = false;
    stateUrgent = false;
    return true;
  }

  return {
    clear,
    pushControl(line) {
      if (control[control.length - 1] === line) return;
      control.push(line);
      if (control.length > CONTROL_LIMIT) control.shift();
    },
    setTrack(id, line) {
      if (id !== trackId) {
        lyrics = [];
        lyricsAt = 0;
        artwork = [];
        artworkAt = 0;
        // A device knows nothing of a new track's playback until its first state, so that one never waits.
        tokens = STATE_BURST;
      }
      trackId = id;
      track = line;
    },
    requestState(urgent = false) {
      stateWanted = true;
      stateUrgent ||= urgent;
    },
    setTheme(line) {
      theme = line;
    },
    setLyrics(id, lines) {
      if (id !== trackId) return;
      lyrics = lines;
      lyricsAt = 0;
    },
    setArtwork(id, lines) {
      if (id !== trackId) return;
      artwork = lines;
      artworkAt = 0;
    },
    next(now) {
      const first = control.shift();
      if (first !== undefined) return { kind: "line", line: first };
      if (track !== null) {
        const line = track;
        track = null;
        return { kind: "line", line };
      }
      if (stateWanted && takeState(now)) return { kind: "state" };
      if (theme !== null) {
        const line = theme;
        theme = null;
        return { kind: "line", line };
      }
      if (lyricsAt < lyrics.length) return { kind: "line", line: lyrics[lyricsAt++] };
      if (artworkAt < artwork.length) return { kind: "line", line: artwork[artworkAt++] };
      if (!stateWanted) return null;
      return { kind: "wait", ms: Math.ceil(((stateUrgent ? 0 : 1) - tokens) * STATE_INTERVAL_MS) };
    },
  };
}
