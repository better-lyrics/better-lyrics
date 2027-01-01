import type { Lyric, LyricPart } from "@braccato/core";
import type { LyricsSync, WireLine, WireLyrics, WireWord } from "@modules/serialDisplay/protocol";

/** No song has this many lines. The cap keeps a malformed result from filling the write queue. */
const MAX_LINES = 2000;

interface LineDecoration {
  readonly romanization?: string;
  readonly translation?: string;
}

export interface LyricsBlockOptions {
  /** Whether the device asked for word timing. */
  readonly words: boolean;
  /** The listener's sync offset. Positive moves the lyrics later, as it does in the side panel. */
  readonly offsetMs: number;
  /** Where the last line ends when the lyrics do not say. */
  readonly trackDurationMs: number;
  readonly source?: string;
  readonly language?: string;
  readonly isRtl: (text: string) => boolean;
}

interface Word {
  readonly part: LyricPart;
  /** 0 for the lead vocal, then 1 for the line's first group of background vocals, 2 for its second. */
  readonly voice: number;
  text: string;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ");
}

function shifted(timeMs: number, offsetMs: number): number {
  return Math.max(0, Math.round(timeMs + offsetMs));
}

/**
 * One word per timed part, in the order the line holds them, which is not the order they are sung
 * in: background vocals are timed on their own and usually overlap the lead. Each word keeps its
 * trailing space, a part that is only whitespace becomes the space after the word before it, and a
 * change of voice always gets one, so the words join into a line that reads properly.
 */
function lineWords(parts: readonly LyricPart[]): Word[] {
  const words: Word[] = [];
  for (const part of parts) {
    const text = collapse(part.words);
    const last = words[words.length - 1];
    const voice = part.isBackground ? (part.backgroundGroup ?? 0) + 1 : 0;
    const spaced = text.startsWith(" ") || (text !== "" && last?.voice !== voice);
    if (last && spaced && !last.text.endsWith(" ")) last.text += " ";
    if (text.trim() !== "") words.push({ part, voice, text: text.trimStart() });
  }
  const final = words[words.length - 1];
  if (final) final.text = final.text.trimEnd();
  return words;
}

/**
 * When a line stops being sung: its own end, background vocals included. Only a line without a
 * duration borrows the start of the next one, because lines overlap and the next line starting is
 * not this one ending.
 */
function lineEnd(lyrics: readonly Lyric[], index: number, trackDurationMs: number): number {
  const line = lyrics[index];
  if (line.durationMs > 0) return line.startTimeMs + line.durationMs;
  for (let next = index + 1; next < lyrics.length; next++) {
    if (lyrics[next].startTimeMs > line.startTimeMs) return lyrics[next].startTimeMs;
  }
  return Math.max(line.startTimeMs, trackDurationMs);
}

/**
 * Turns the lines the side panel shows into the lines a device is sent, in order of their start.
 * `decorations` holds the translation and romanization the panel shows for each index of `source`,
 * whichever provider or service they came from.
 */
export function buildLyricsBlock(
  source: readonly Lyric[],
  decorations: Readonly<Record<number, LineDecoration | undefined>>,
  options: LyricsBlockOptions
): WireLyrics {
  const timed = source.some(line => line.startTimeMs !== 0);
  const order = source.map((_, index) => index).slice(0, MAX_LINES);
  if (timed) order.sort((a, b) => source[a].startTimeMs - source[b].startTimeMs);
  const lyrics = order.map(index => source[index]);

  const words = lyrics.map(line => (line.isInstrumental ? [] : lineWords(line.parts ?? [])));
  const texts = lyrics.map((line, index) => {
    if (line.isInstrumental) return "";
    return words[index].length > 0 ? words[index].map(word => word.text).join("") : collapse(line.words).trim();
  });
  const directions = texts.map(text => text !== "" && options.isRtl(text));
  const written = texts.filter(text => text !== "").length;
  const rtl = written > 0 && directions.filter(Boolean).length * 2 > written;

  let wordTimed = false;
  const lines = lyrics.map((line, index): WireLine => {
    const sendWords = options.words && timed && words[index].some(word => word.part.durationMs > 0);
    if (sendWords) wordTimed = true;
    const decoration = decorations[order[index]];
    return {
      start: timed ? shifted(line.startTimeMs, options.offsetMs) : 0,
      end: timed ? shifted(lineEnd(lyrics, index, options.trackDurationMs), options.offsetMs) : 0,
      text: texts[index],
      words: sendWords
        ? words[index].map(({ part, voice, text }): WireWord => {
            const start = shifted(part.startTimeMs, options.offsetMs);
            const duration = Math.max(0, Math.round(part.durationMs));
            return voice > 0 ? [start, duration, text, voice] : [start, duration, text];
          })
        : undefined,
      translation: decoration?.translation?.trim() || undefined,
      romanization: decoration?.romanization?.trim() || undefined,
      agent: line.agent || undefined,
      background: (words[index].length > 0 && words[index].every(word => word.voice > 0)) || undefined,
      instrumental: line.isInstrumental || undefined,
      rtl: texts[index] !== "" && directions[index] !== rtl ? directions[index] : undefined,
    };
  });

  const sync: LyricsSync = wordTimed ? "word" : timed ? "line" : "none";
  return { status: "ok", sync, lines, source: options.source, language: options.language, rtl };
}
