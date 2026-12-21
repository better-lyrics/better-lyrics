import type { Lyric, LyricSyncType } from "@braccato/core";
import type { Rule } from "@core/lyricsTheme/program";

export interface ThemeState {
  sync: LyricSyncType;
  playing: boolean;
  fullscreen: boolean;
  hdr?: boolean;
  viewport?: readonly string[];
}

export function sourceSync(lyrics: readonly Lyric[]): LyricSyncType {
  if (lyrics.some(line => !line.isInstrumental && line.parts?.some(part => part.durationMs !== 0))) return "richsync";
  return lyrics.some(line => line.startTimeMs !== 0) ? "synced" : "none";
}

export function fullscreen(doc: Document): boolean {
  return !!doc.fullscreenElement || !!doc.querySelector("ytmusic-app-layout[player-fullscreened]:not([blyrics-dfs])");
}

export function resolveSettings(rules: Rule[], state: ThemeState): Map<string, string> {
  const active = new Set([
    ...(state.viewport ?? []),
    state.sync,
    state.hdr ? "hdr" : "sdr",
    state.playing ? "playing" : "paused",
    state.fullscreen ? "fullscreen" : "windowed",
  ]);
  const result = new Map<string, string>();
  for (const rule of rules)
    if (rule.conditions.every(term => active.has(term)))
      for (const [key, value] of Object.entries(rule.settings)) result.set(key, value);
  return result;
}

export function viewportQueries(rules: Rule[], win: Window) {
  const queries = new Map<string, MediaQueryList>();
  for (const { conditions } of rules)
    for (const term of conditions) {
      const match = /^((?:min|max)-(?:width|height))\(([^)]+)\)$/.exec(term);
      if (match && !queries.has(term)) queries.set(term, win.matchMedia(`(${match[1]}: ${match[2]})`));
    }
  return queries;
}

export function matchedViewport(queries: Map<string, MediaQueryList>) {
  return Array.from(queries.keys()).filter(key => queries.get(key)?.matches);
}

export function instrumentalFilter(
  rules: Rule[],
  playing: boolean,
  full: boolean,
  viewport: readonly string[] = [],
  hdr = false
): Set<LyricSyncType> {
  const hidden = new Set<LyricSyncType>();
  for (const sync of ["richsync", "synced", "none"] as const)
    if (
      resolveSettings(rules, { sync, playing, fullscreen: full, viewport, hdr })
        .get("blyrics-hide-instrumental-only")
        ?.toLowerCase() === "true"
    )
      hidden.add(sync);
  return hidden;
}
