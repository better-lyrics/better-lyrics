import { parseThemeConfig } from "@braccato/core/themeSettings";

export interface Rule {
  conditions: string[];
  values: Record<string, string>;
  settings: Record<string, string>;
  keyframes: Record<string, { offset: string; values: Record<string, string> }[]>;
}

export interface PlaybackTheme {
  css: string;
  rules: Rule[];
  stylized?: boolean;
  usesAlbum?: boolean;
  albumColors?: Record<string, string>;
}

export function sourceSettings(source: string): Rule[] {
  const settings = parseThemeConfig(source);
  if (!settings.size) return [];
  return [{ conditions: [], values: {}, keyframes: {}, settings: Object.fromEntries(settings) }];
}

export function resolveTokens(source: string, rules: Rule[]): void {
  if (!source.includes("$")) return;
  const definitions = new Map<string, string>();
  for (const match of source.matchAll(
    /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\$([\w-]+)\s*:\s*([^;]+);/g
  )) {
    if (match[1]) definitions.set(match[1], match[2].trim());
  }
  let budget = 1048576;
  function expand(input: string, depth = 0): string {
    if (depth > 32 || (budget -= input.length) < 0) throw new Error("Theme variable expansion exceeds the limit");
    return input.replace(/\$([\w-]+)/g, (token, name: string) => {
      const value = definitions.get(name);
      if (value === undefined) return token;
      return expand(value, depth + 1);
    });
  }
  function resolve(values: Record<string, string>) {
    for (const [key, value] of Object.entries(values)) if (value.includes("$")) values[key] = expand(value);
  }
  for (const rule of rules) {
    resolve(rule.values);
    for (const frames of Object.values(rule.keyframes)) for (const frame of frames) resolve(frame.values);
  }
}

export let playbackTheme: PlaybackTheme = { css: "", rules: [] };
export function setPlaybackTheme(theme: PlaybackTheme) {
  playbackTheme = theme;
}
