import { defaultTheme } from "../../../theme-compiler/pkg/defaultTheme";

export const DEFAULT_THEME_FILE = "Default.rics";

// A stored copy of the unedited starter consists of its header and a
// commented example. Preserve any actual declarations or additional text.
const starter =
  /^\s*\/\* Default, a theme for BetterLyrics by BetterLyrics (?:undefined)? \*\/\s*\/\* Start with @lyrics (?:(?!\*\/)[\s\S])*\*\/\s*$/;

export function editableTheme(source: string): string {
  return !source.trim() || starter.test(source) ? defaultTheme.source : source;
}

export async function compileForPlayback(source: string, compile: (source: string) => Promise<string | null>) {
  const theme = editableTheme(source);
  return theme === defaultTheme.source ? defaultTheme.css : compile(theme);
}
