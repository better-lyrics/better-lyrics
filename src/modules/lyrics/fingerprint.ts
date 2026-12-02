/**
 * @fileoverview The blf1 lyric fingerprint: what listeners vote on when they rate a lyric source.
 *
 * A fingerprint hashes the lines people see, not the payload a provider sent, so the same lyrics
 * served by two providers (Apple TTML through Better Lyrics and BiniLyrics, say) share one entry and
 * one set of votes. Layout noise does not split entries; a real change to the words or timing does.
 *
 * blf1 spec. The canonical form is `{ sync, lines }`:
 * - `sync`: the sync type of the source key that served the lyrics ("syllable" | "word" | "line" |
 *   "unsynced").
 * - `lines`: one object per parsed line, in order. Lines marked `isInstrumental` are skipped, and so
 *   are lines with no text once normalised and no timed part with text.
 *   - `s`: the line start in ms, rounded to the nearest 10 ms. Left out when `sync` is "unsynced".
 *   - `t`: the line text, NFC-normalised, every whitespace run folded to one space, trimmed.
 *   - `w`: syllable and word sync only. The parts that are not background vocals, as
 *     `[startMs rounded to 10, text]`, where text is NFC-normalised with whitespace runs folded to one
 *     space but not trimmed (a trailing space marks a word boundary). Parts that are only whitespace
 *     are dropped. Left out when empty.
 *   - `bg`: syllable and word sync only. Background-vocal parts, in the same shape as `w`. Left out
 *     when empty.
 * - Translations, romanization, agents, songwriters, keys, durations and all metadata are left out.
 *
 * The form is serialised as canonical JSON (object keys sorted by UTF-16 code unit, no whitespace,
 * numbers and strings as `JSON.stringify` writes them) and hashed with SHA-256 over its UTF-8
 * bytes. The fingerprint is `"blf1:"` followed by the 64 lowercase hex digits of the digest.
 *
 * Changing any rule above means a new prefix (blf2) and a migration of stored entries, never a
 * silent change to blf1.
 */

import type { SyncType } from "@constants";
import type { Lyric, LyricPart } from "@modules/lyrics/providers/shared";

export const FINGERPRINT_PREFIX = "blf1:";

export interface LyricFingerprint {
  /** `blf1:` followed by 64 lowercase hex digits. */
  id: string;
  syncType: SyncType;
  /** Lines in the canonical form, which is what the contract's `lineCount` counts. */
  lineCount: number;
}

type CanonicalPart = [number, string];

interface CanonicalLine {
  s?: number;
  t: string;
  w?: CanonicalPart[];
  bg?: CanonicalPart[];
}

interface CanonicalForm {
  sync: SyncType;
  lines: CanonicalLine[];
}

const round10 = (ms: number): number => Math.round((Number.isFinite(ms) ? ms : 0) / 10) * 10;

const foldWhitespace = (text: string): string => (text ?? "").normalize("NFC").replace(/\s+/g, " ");

function canonicalParts(parts: readonly LyricPart[], background: boolean): CanonicalPart[] {
  return parts
    .filter(part => !!part.isBackground === background && foldWhitespace(part.words).trim() !== "")
    .map(part => [round10(part.startTimeMs), foldWhitespace(part.words)]);
}

export function canonicalForm(syncType: SyncType, lyrics: readonly Lyric[]): CanonicalForm {
  const timedParts = syncType === "syllable" || syncType === "word";
  const lines: CanonicalLine[] = [];
  for (const lyric of lyrics) {
    if (lyric.isInstrumental) continue;
    const line: CanonicalLine = { t: foldWhitespace(lyric.words).trim() };
    if (syncType !== "unsynced") line.s = round10(lyric.startTimeMs);
    if (timedParts && lyric.parts) {
      const words = canonicalParts(lyric.parts, false);
      const background = canonicalParts(lyric.parts, true);
      if (words.length > 0) line.w = words;
      if (background.length > 0) line.bg = background;
    }
    if (line.t === "" && !line.w && !line.bg) continue;
    lines.push(line);
  }
  return { sync: syncType, lines };
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter(key => record[key] !== undefined)
    .sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function fingerprintLyrics(syncType: SyncType, lyrics: readonly Lyric[]): Promise<LyricFingerprint> {
  const form = canonicalForm(syncType, lyrics);
  return {
    id: FINGERPRINT_PREFIX + (await sha256Hex(canonicalJson(form))),
    syncType,
    lineCount: form.lines.length,
  };
}

/** Hashes an arbitrary string the same way, for callers that need a stable seed (exploration). */
export function hashHex(text: string): Promise<string> {
  return sha256Hex(text);
}
