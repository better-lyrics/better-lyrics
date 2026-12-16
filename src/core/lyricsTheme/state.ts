import type { Lyric, LyricSyncType } from "@braccato/core";
import { parseThemeConfig } from "@braccato/core/themeSettings";

export interface ThemeState {
  sync: LyricSyncType;
  playing: boolean;
  fullscreen: boolean;
}

// Match the timing of the input, even when the matching rule disables rich sync.
export function sourceSync(lyrics: readonly Lyric[]): LyricSyncType {
  if (lyrics.some(line => !line.isInstrumental && line.parts?.some(part => part.durationMs !== 0))) return "richsync";
  return lyrics.some(line => line.startTimeMs !== 0) ? "synced" : "none";
}

export function fullscreen(doc: Document): boolean {
  return !!doc.fullscreenElement || !!doc.querySelector("ytmusic-app-layout[player-fullscreened]:not([blyrics-dfs])");
}

const conditional = /(\/\* @lyrics-if ([a-z ]+); )(?:blyrics-)?([a-z-]+)(?= = )/g;

// Each renderer reads its own copy of the comments, including a PiP view
// mirroring a sheet already resolved for the opener. Always recheck the guard.
export function resolveSettings(css: string, state: ThemeState): string {
  if (!css.includes("/* @lyrics-if ")) return css;
  const active = new Set([
    state.sync,
    state.playing ? "playing" : "paused",
    state.fullscreen ? "fullscreen" : "windowed",
  ]);
  return css.replace(conditional, (_, prefix: string, terms: string, key: string) => {
    const matches = terms.split(" ").every(term => active.has(term));
    return prefix + (matches ? "blyrics-" : "") + key;
  });
}

// Instrumental-only filtering runs before a renderer exists. Providers may
// disagree about timing, so evaluate the filter against each candidate.
export function instrumentalFilter(css: string, playing: boolean, full: boolean): Set<LyricSyncType> {
  const hidden = new Set<LyricSyncType>();
  if (css.includes("hide-instrumental-only")) {
    for (const sync of ["richsync", "synced", "none"] as const) {
      const config = parseThemeConfig(resolveSettings(css, { sync, playing, fullscreen: full }));
      if (config.get("blyrics-hide-instrumental-only")?.toLowerCase() === "true") hidden.add(sync);
    }
  }
  return hidden;
}
