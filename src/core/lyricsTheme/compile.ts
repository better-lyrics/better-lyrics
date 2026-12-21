import { resolveTokens, sourceSettings, type Rule } from "@core/lyricsTheme/program";
import { compileWithDetails, defaultConfig, ErrorCode, type CompileError, type CompileWarning } from "rics";
import { default as init, compile_lyrics, complete_lyrics, describe_lyrics } from "@theme-compiler/lyrics_theme.js";

interface Report {
  code: string;
  from: number;
  to: number;
  message: string;
  help: string[];
  replacement?: string;
  related: { from: number; to: number; message: string }[];
}

interface Lowered {
  rules: Rule[];
  blocks: { from: number; to: number; css: string }[];
  errors: Report[];
  warnings: Report[];
}

let ready: Promise<unknown> | undefined;
export async function prepareTheme(source: string) {
  if (!source.includes("@lyrics")) return;
  ready ??= init({ module_or_path: chrome.runtime.getURL("wasm/theme.wasm") }).catch(error => {
    ready = undefined;
    throw error;
  });
  await ready;
}

export interface ThemeDocumentation {
  label: string;
  kind: string;
  key: string;
  target: string;
  example: string;
  definition?: [number, number];
}

export function describeTheme(
  source: string,
  offset: number
): { from: number; to: number; docs: ThemeDocumentation } | undefined {
  return describe_lyrics(source, offset);
}

export function completeTheme(source: string, token: string, suffix: string): ThemeDocumentation[] {
  return complete_lyrics(source, token, suffix);
}

interface Result {
  motionWarnings?: Report[];
  rules?: Rule[];
  lyrics?: boolean;
  css: string;
  errors: (CompileError & { report?: Report })[];
  warnings: CompileWarning[];
}

export function compileTheme(source: string): Result {
  const options = { timeout: 3000, maxIterations: 10000 };
  try {
    if (!source.includes("@lyrics")) return { ...compileWithDetails(source, options), rules: sourceSettings(source) };
    if (source.length > defaultConfig.maxInputSize) throw new Error("Theme exceeds the RICS size limit");
    let output = "";
    let last = 0;
    const replacements = [];
    const { blocks, errors, rules, warnings: motionWarnings }: Lowered = compile_lyrics(source);
    if (errors.length)
      return {
        css: "",
        lyrics: true,
        motionWarnings,
        warnings: [],
        errors: errors.map(report => ({
          type: "error",
          code: ErrorCode.SYNTAX_ERROR,
          report,
          message: [report.message, ...report.help].join(" "),
          start: location(source, report.from),
          end: location(source, report.to),
        })),
      };
    for (const { from, to, css } of blocks) {
      output += source.slice(last, from);
      const start = output.length;
      output += css;
      replacements.push({ start, end: output.length, sourceStart: from, sourceEnd: to });
      last = to;
    }
    const lowered = output + source.slice(last);
    const preprocessed =
      /(?:^|\n)\s*\/\/|\$[\w-]+|#\{|@(?:mixin|include|extend|function|if|else|for|each|while|return|use|forward|content|debug|warn|error)\b/.test(
        lowered
      );
    if (replacements.length && !preprocessed && /(?:^|[{};])\s*&/m.test(lowered))
      return {
        css: lowered,
        lyrics: true,
        motionWarnings,
        rules: [...sourceSettings(source), ...rules],
        errors: [],
        warnings: [],
      };
    const result = compileWithDetails(lowered, options);
    if (!replacements.length) return { ...result, rules: sourceSettings(source) };
    for (const diagnostic of [...result.errors, ...result.warnings]) {
      for (const loc of [diagnostic.start, diagnostic.end]) {
        if (!loc) continue;
        const replacement = replacements.findLast(r => r.start <= loc.offset);
        if (replacement)
          Object.assign(
            loc,
            location(
              source,
              loc.offset < replacement.end
                ? replacement.sourceStart
                : loc.offset - replacement.end + replacement.sourceEnd
            )
          );
      }
    }
    if (result.errors.length && result.errors.every(issue => issue.code === ErrorCode.TYPE_ERROR) && !preprocessed) {
      return {
        css: lowered,
        lyrics: true,
        motionWarnings,
        rules: [...sourceSettings(source), ...rules],
        errors: [],
        warnings: result.warnings,
      };
    }
    if (!result.errors.length) resolveTokens(source, rules);
    return { ...result, lyrics: true, motionWarnings, rules: [...sourceSettings(source), ...rules] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      lyrics: source.includes("@lyrics"),
      css: "",
      warnings: [],
      errors: [{ type: "error", code: ErrorCode.SYNTAX_ERROR, message, start: location(source, 0) }],
    };
  }
}

function location(source: string, offset: number) {
  const lines = source.slice(0, offset).split("\n");
  return { offset, line: lines.length, column: lines[lines.length - 1].length };
}
