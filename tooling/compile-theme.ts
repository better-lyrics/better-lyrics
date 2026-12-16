import { readFileSync, writeFileSync } from "node:fs";
import { compileTheme } from "../src/core/lyricsTheme/compile";
import { initSync } from "../theme-compiler/pkg/lyrics_theme.js";

const file = process.argv[2];
const source = readFileSync(file ?? 0, "utf8");
if (source.includes("@lyrics"))
  initSync({ module: readFileSync(new URL("../theme-compiler/pkg/lyrics_theme_bg.wasm", import.meta.url)) });
const { css, errors, warnings } = compileTheme(source);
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
  // The default view needs neither a fetch nor a Wasm compiler instantiation.
  writeFileSync(
    new URL("../theme-compiler/pkg/defaultTheme.ts", import.meta.url),
    `export const defaultTheme = ${JSON.stringify({ source, css })};\n`
  );
} else process.stdout.write(css + "\n");
