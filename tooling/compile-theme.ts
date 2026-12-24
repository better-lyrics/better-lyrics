import { readFileSync, writeFileSync } from "node:fs";
import { compileTheme } from "@core/lyricsTheme/compile";
import { initSync } from "@braccato/theme-compiler/web";

const file = process.argv[2];
const source = readFileSync(file ?? 0, "utf8");
if (source.includes("@lyrics"))
  initSync({
    module: readFileSync(
      process.env.BL_THEME_WASM ?? new URL(import.meta.resolve("@braccato/theme-compiler/lyrics_theme_bg.wasm"))
    ),
  });
const { css, errors, warnings, rules = [] } = compileTheme(source);
const lines = source.split("\n");
for (const issue of [...errors, ...warnings]) {
  const where = issue.start ? `:${issue.start.line}:${issue.start.column + 1}` : "";
  const report = "report" in issue && issue.report;
  console.error(
    `${file ?? "stdin"}${where} ${issue.type} [${report ? report.code : issue.code}] ${report ? report.message : issue.message}`
  );
  if (report && issue.start) {
    const { line, column } = issue.start;
    const text = lines[line - 1];
    console.error(text);
    console.error(
      text.slice(0, column).replace(/[^\t]/gu, " ") +
        "^".repeat(Math.max(1, Math.min(text.length - column, report.to - report.from)))
    );
    for (const related of report.related)
      console.error(`${related.message} on line ${source.slice(0, related.from).split("\n").length}`);
    for (const note of report.help) console.error(note);
  }
}
if (errors.length) process.exitCode = 1;
else if (process.argv[3] === "--bundle-default") {
  writeFileSync(
    new URL("../src/core/generated/defaultTheme.ts", import.meta.url),
    `import type {PlaybackTheme} from "@core/lyricsTheme/program";\nexport const defaultTheme:PlaybackTheme & {source:string} = ${JSON.stringify({ source, css, rules })};\n`
  );
} else if (process.argv[3] === "--program") process.stdout.write(JSON.stringify({ rules }) + "\n");
else process.stdout.write(css + "\n");
