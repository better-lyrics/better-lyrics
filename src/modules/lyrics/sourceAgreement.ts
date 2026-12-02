/**
 * @fileoverview Checks lyric sources against YouTube's own lyrics and against each other.
 *
 * YouTube's lyrics are sometimes truncated or belong to another song, and then every source fails
 * the check even though they all found the right one. Independent sources landing on the same text
 * is the stronger signal, so a majority that agrees is let through.
 *
 * The priority-list selection uses the check as a filter: a mismatch is withdrawn, and the agreeing
 * majority is put back when nothing matches. Ranked selection uses it as a penalty instead, so votes
 * can overrule it: {@link youtubeMismatch} scales a rank penalty, and agreeing with the majority earns
 * a small bonus.
 */

import { stringSimilarity } from "@modules/lyrics/lyricParseUtils";

const LYRICS_MATCH_THRESHOLD = 0.5;
const LYRICS_MISMATCH_THRESHOLD = 0.3;

export function lyricsMatch(a: string, b: string): boolean {
  return stringSimilarity(a, b) >= LYRICS_MATCH_THRESHOLD;
}

/**
 * How far lyrics are from YouTube's, as a penalty weight: 0 at a similarity of 0.5 or more, 1 at 0.3
 * or less, linear between, and 0 when YouTube has no lyrics to compare with.
 */
export function youtubeMismatch(text: string, youtubeText: string | null): number {
  if (youtubeText === null) return 0;
  const similarity = stringSimilarity(text, youtubeText);
  if (similarity >= LYRICS_MATCH_THRESHOLD) return 0;
  if (similarity <= LYRICS_MISMATCH_THRESHOLD) return 1;
  return (LYRICS_MATCH_THRESHOLD - similarity) / (LYRICS_MATCH_THRESHOLD - LYRICS_MISMATCH_THRESHOLD);
}

interface SourceText<K> {
  key: K;
  /** Keys sharing a source are variants of one upstream answer and count as a single voice. */
  source: string;
  text: string;
}

/**
 * The keys of the sources that agree with each other, when they are at least two and more than half
 * of all the sources given. Empty when there is no such majority. Entries are best first, and a
 * source is judged by its best entry.
 */
export function agreeingKeys<K>(entries: readonly SourceText<K>[]): K[] {
  const textBySource = new Map<string, string>();
  for (const entry of entries) {
    if (!textBySource.has(entry.source)) textBySource.set(entry.source, entry.text);
  }

  let agreed: string[] = [];
  for (const text of textBySource.values()) {
    const supporters = [...textBySource].filter(([, other]) => lyricsMatch(text, other)).map(([source]) => source);
    if (supporters.length > agreed.length) agreed = supporters;
  }

  if (agreed.length < 2 || agreed.length * 2 <= textBySource.size) return [];
  return entries.filter(entry => agreed.includes(entry.source)).map(entry => entry.key);
}
