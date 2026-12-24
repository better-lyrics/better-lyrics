import type { PlaybackTheme } from "@core/lyricsTheme/program";
import { defaultTheme } from "@core/generated/defaultTheme";

export const DEFAULT_THEME_FILE = "Default.rics";

const starter =
  /^\s*\/\* Default, a theme for BetterLyrics by BetterLyrics (?:undefined)? \*\/\s*\/\* Start with @lyrics (?:(?!\*\/)[\s\S])*\*\/\s*$/;

export function editableTheme(source: string): string {
  return !source.trim() || starter.test(source) ? defaultTheme.source : source;
}

export async function compileForPlayback(
  source: string,
  compile: (source: string) => Promise<PlaybackTheme | null>
): Promise<PlaybackTheme | null> {
  const theme = editableTheme(source);
  return theme === defaultTheme.source ? { css: defaultTheme.css, rules: defaultTheme.rules } : compile(theme);
}
