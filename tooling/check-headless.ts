import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compileTheme } from "@core/lyricsTheme/compile";
import { initSync } from "@braccato/theme-compiler/web";

const binary = resolve(process.argv[2] ?? "../braccato/packages/core-rs/target/debug/examples/render");
const dir = mkdtempSync(join(tmpdir(), "lyrics-headless-"));
const env = { ...process.env };
delete env.DISPLAY;
delete env.WAYLAND_DISPLAY;
try {
  initSync({ module: readFileSync(new URL(import.meta.resolve("@braccato/theme-compiler/lyrics_theme_bg.wasm"))) });
  const lyrics = join(dir, "song.json");
  const theme = join(dir, "theme.json");
  writeFileSync(
    lyrics,
    JSON.stringify(
      ["First light", "The river is rising", "Through the night"].map((words, index) => {
        const startTimeMs = index * 2250;
        return { words, startTimeMs, durationMs: 2700, parts: [{ words, startTimeMs, durationMs: 2700 }] };
      })
    )
  );
  const files = ["public/css/themes", "tooling/fixtures/themes"].flatMap(folder =>
    readdirSync(folder)
      .filter(name => name.endsWith(".rics"))
      .map(name => join(folder, name))
  );
  assert.ok(files.length);
  let count = 0;
  for (const file of files) {
    const { rules, errors } = compileTheme(readFileSync(file, "utf8"));
    assert.deepEqual(errors, []);
    assert.ok(rules?.length, file);
    const program = JSON.stringify({ rules });
    assert.doesNotMatch(program, /\$[\w-]+/);
    writeFileSync(theme, program);
    const distinct = new Set<string>();
    for (const mode of ["scroll", "stage", "pip", "pip-stage"]) {
      for (const hdr of [false, true]) {
        const output = join(dir, hdr ? "out.rgba16f" : "out.png");
        const frames = ["3.143", "1.07"].map((time, index) => {
          execFileSync(
            binary,
            [
              lyrics,
              theme,
              time,
              "381",
              "249",
              output,
              "--mode",
              mode,
              ...(hdr ? ["--hdr"] : []),
              ...(index ? ["--paused", "--fullscreen"] : []),
            ],
            { env }
          );
          const bytes = readFileSync(output);
          if (hdr) {
            assert.equal(bytes.length, 381 * 249 * 8);
            assert.ok(
              bytes.some((b, i) => i % 8 === 7 && b > 0),
              file + " " + mode
            );
          } else {
            assert.equal(bytes.toString("ascii", 1, 4), "PNG");
            assert.ok(bytes.length > 1024, file + " " + mode);
          }
          count++;
          return bytes;
        });
        assert.ok(!frames[0].equals(frames[1]), file + " " + mode);
        if (!hdr) distinct.add(frames[0].toString("base64"));
      }
    }
    assert.ok(distinct.size === 4, file + " failed to change layouts");
  }
  console.log(files.length + " themes, " + count + " headless frames passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
