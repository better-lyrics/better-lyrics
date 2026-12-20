import type { Diagnostic } from "@codemirror/lint";
import { themeFonts } from "@modules/ui/lyricFont";

export function fontDiagnostics(source: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const references = /\/\*[\s\S]*?\*\/|(@import\s+(?:url\(\s*)?|url\(\s*)["']?(https?:\/\/[^\s"')]+)/gi;
  for (const match of source.matchAll(references)) {
    const address = match[2];
    if (!address || !URL.canParse(address)) continue;
    const url = new URL(address);
    const stylesheet = match[1].startsWith("@");
    if (!stylesheet && !/\.(woff2?|otf|ttf)$/i.test(url.pathname)) continue;
    const origins = stylesheet ? themeFonts.stylesheetOrigins : themeFonts.fontOrigins;
    if (origins.includes(url.origin) && !url.username && !url.password) continue;
    const from = match.index + match[0].length - address.length;
    diagnostics.push({
      from,
      to: from + address.length,
      severity: "warning",
      source: "lyrics",
      message: `The lyric renderer only loads ${stylesheet ? "font stylesheets" : "fonts"} over HTTPS without credentials from ${origins.map(origin => new URL(origin).hostname).join(", ")}.`,
    });
  }
  return diagnostics;
}
