#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, watch, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { prepare, prepareTheme, root, run, sha } from "./prepare.mjs";
import { rendererFiles } from "./rendererFiles.mjs";

const [command = "help", ...args] = process.argv.slice(2);
const repo = resolve(process.env.BRACCATO_DIR || join(root, "../braccato"));
const local = join(repo, "packages/core-rs");
const output = join(root, "dist/chrome");
const installed = join(root, "node_modules/@braccato/core");
const json = file => JSON.parse(readFileSync(file, "utf8"));
const hash = file => sha(readFileSync(file));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const revision = cwd => git(cwd, "rev-parse", "HEAD") + (git(cwd, "status", "--porcelain") ? "+dirty" : "");
const paths = (dir, names) => names.map(name => join(dir, name));
const rustInputs = paths(local, [
  "src",
  "fonts",
  ".cargo/config.toml",
  "build.rs",
  "Cargo.toml",
  "Cargo.lock",
  "scripts/run.mjs",
  "../../scripts/rust.mjs",
  "../theme-compiler/values/src",
  "../theme-compiler/values/Cargo.toml",
]);
const compiler = join(repo, "packages/theme-compiler");
const compilerInputs = paths(compiler, [
  "src",
  "values/src",
  "values/Cargo.toml",
  "Cargo.toml",
  "Cargo.lock",
  "run.mjs",
  "examples",
  "smoke.test.js",
  "../../scripts/rust.mjs",
]);
// Older renderer checkouts keep their browser modules directly in js/.
const buildWeb = existsSync(join(local, "scripts/web.mjs"));
const buildBackground = existsSync(join(local, "scripts/background.mjs"));
const sharedInputs = [
  join(local, "scripts/shared.mjs"),
  join(local, "package.json"),
  ...(buildWeb
    ? paths(local, ["scripts/web.mjs", "tsconfig.web.json", "web", "js/renderer.d.ts", "js/element.d.ts"])
    : []),
  ...paths(
    local,
    buildBackground
      ? [
          "scripts/background.mjs",
          "tsconfig.background.json",
          "../../tsconfig.json",
          "../../scripts/rust.mjs",
          "js/background.ts",
          "js/background-gl.ts",
          "background/Cargo.toml",
          "background/Cargo.lock",
          "background/src",
          "src/background/frame.rs",
          "src/background/blur.rs",
          "src/shaders/background-web.wgsl",
        ]
      : ["js/background.js", "js/background-gl.js"]
  ),
  join(local, "src/shaders/background.wgsl"),
  join(local, "src/shaders/color.wgsl"),
  ...paths(repo, [
    "packages/core/src",
    "packages/core/package.json",
    "packages/types/src",
    "pnpm-lock.yaml",
    "tooling/build-package.ts",
    "tooling/tsconfig.package.json",
  ]),
];
const requireRust = { BRACCATO_REQUIRE_RUST: "1" };

// Windows package managers often install .cmd shims. Only fixed setup
// commands go through cmd.exe. Forward user arguments directly to Node.
function setup(cwd, command, env) {
  if (process.platform === "win32") {
    run(cwd, process.env.ComSpec || "cmd.exe", ["/d", "/c", command], env);
  } else {
    const [program, ...args] = command.split(" ");
    run(cwd, program, args, env);
  }
}

function dependencies(published) {
  if (!published && !existsSync(join(local, "Cargo.toml")))
    throw new Error("Set BRACCATO_DIR to the matching Braccato checkout or use --published");
  if (!existsSync(join(root, "node_modules/playwright-core/package.json")))
    setup(
      root,
      existsSync(join(root, "node_modules")) ? "npm install --no-audit --no-fund" : "npm ci --no-audit --no-fund"
    );
  const needsTypes =
    (buildWeb || buildBackground) && !existsSync(join(local, "node_modules/@webgpu/types/package.json"));
  if (!published && (needsTypes || !existsSync(join(repo, "node_modules/.bin/turbo"))))
    setup(repo, "pnpm install --frozen-lockfile", { CI: "true" });
}

function renderer() {
  prepare(
    "theme-compiler",
    compilerInputs,
    [join(compiler, "dist")],
    () => run(compiler, process.execPath, ["run.mjs", "build"], requireRust),
    true
  );
  const sharedOutputs = [join(local, "dist"), join(repo, "packages/core/dist")];
  if (buildWeb) sharedOutputs.push(join(local, "js"));
  prepare(
    "renderer-shared",
    sharedInputs,
    sharedOutputs,
    () => {
      setup(repo, "pnpm exec turbo build --filter=@braccato/core-dom...", requireRust);
      run(local, process.execPath, ["scripts/shared.mjs"], requireRust);
    },
    buildBackground
  );
  prepare(
    "renderer",
    rustInputs,
    [join(local, "pkg")],
    () => run(local, process.execPath, ["scripts/run.mjs", "build"], requireRust),
    true
  );
}

function build(published) {
  const core = published ? installed : local;
  if (published) {
    const pin = json(join(root, "package.json")).dependencies["@braccato/core"];
    if (
      realpathSync(installed) !== join(realpathSync(join(root, "node_modules")), "@braccato/core") ||
      json(join(installed, "package.json")).version !== pin
    )
      throw new Error("Published mode requires the lockfile version of @braccato/core. Run npm ci.");
  } else renderer();
  prepareTheme(core);
  run(root, process.execPath, ["--import", "tsx", "tooling/generate-locales.ts"]);
  const expected = {
    "css/themes/Default.rics": hash(join(root, "public/css/themes/Default.rics")),
    "wasm/theme.wasm": hash(join(core, "../theme-compiler/dist/lyrics_theme_bg.wasm")),
  };
  for (const [file, source] of rendererFiles(join(core, "pkg/braccato_core_rs_bg.wasm"))) {
    // Rspack minifies the fallback loader. Hash its emitted JavaScript below.
    if (!file.endsWith(".js")) expected[file] = hash(source);
  }
  const extension = join(root, "node_modules/extension");
  const entry = join(extension, json(join(extension, "package.json")).bin.extension);
  run(
    root,
    process.execPath,
    [entry, "build", "--browser", "chrome", "--silent", ...(command === "dev" ? ["--no-minify"] : [])],
    {
      BL_LOCAL_CORE: published ? "" : local,
    }
  );
  const manifestPath = join(output, "manifest.json");
  const manifest = json(manifestPath);
  for (const [file, digest] of Object.entries(expected)) {
    if (hash(join(output, file)) !== digest) throw new Error("Packaged asset mismatch: " + file);
  }
  for (const path of readdirSync(output, { recursive: true }).sort()) {
    const file = path.replaceAll("\\", "/");
    if (/\.(js|html|css|rics|woff2)$/.test(file) || /^fonts\/lyrics\/.*\.json$/.test(file))
      expected[file] ??= hash(join(output, path));
  }
  const info = {
    extension: revision(root),
    renderer: published ? "published" : revision(repo),
    version: json(join(core, "package.json")).version,
    assets: expected,
  };
  const id = sha(
    JSON.stringify({
      info,
      manifest,
      locales: readdirSync(join(output, "_locales"))
        .sort()
        .map(language => hash(join(output, "_locales", language, "messages.json"))),
    })
  ).slice(0, 12);
  info.id = id;
  manifest.version_name = (manifest.version_name ?? manifest.version) + " · bl " + id;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  writeFileSync(join(output, "build-info.json"), JSON.stringify(info, null, 2));
  console.log(
    "Chrome build",
    id,
    "\nExtension",
    info.extension,
    "\nRenderer",
    info.renderer,
    info.version,
    "\n" + output
  );
  return { info, id };
}

async function main() {
  if (command === "help" || command === "--help") {
    console.log(`bl build | dev | smoke [--published] [--headed | --no-headed] [--video ID] [--software]
bl test [--jobs N] [path fragments...]
bl browser <Braccato browser check> [...]
bl compare [benchmark options]

build prepares unpacked Chrome with local Braccato. dev watches and reloads it.
smoke checks a fresh YouTube Music session. --video adds playback and lyrics.
Set BRACCATO_DIR for a non-sibling checkout or CHROME_PATH for Chromium.`);
    return;
  }
  if (command === "test") {
    dependencies(true);
    run(root, process.execPath, ["--import", "tsx", "tooling/generate-locales.ts"]);
    prepareTheme();
    run(root, process.execPath, ["--import", "tsx", "tooling/run-selfchecks.ts", ...args]);
    return;
  }
  if (command === "browser" || command === "compare") {
    dependencies(false);
    renderer();
    if (command === "compare")
      run(repo, process.execPath, ["--import", "tsx", "tooling/bench.ts", "--compare", ...args]);
    else {
      if (!args.length) throw new Error("Choose browser checks, e.g. bl browser stage song-switch");
      for (const name of args) {
        if (
          !/^[a-z][a-z-]*$/.test(name) ||
          ["harness", "headless"].includes(name) ||
          !existsSync(join(repo, "tooling/browser", name + ".ts"))
        )
          throw new Error("Unknown browser check: " + name);
        run(repo, process.execPath, ["--import", "tsx", "tooling/browser/" + name + ".ts"]);
      }
    }
    return;
  }
  if (!["dev", "build", "smoke"].includes(command)) throw new Error("Unknown command. Run bl help.");
  const { values } = parseArgs({
    args,
    options: {
      published: { type: "boolean" },
      software: { type: "boolean" },
      headed: {
        type: "boolean",
        default:
          command === "dev" && (process.platform !== "linux" || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)),
      },
      video: { type: "string" },
    },
    allowNegative: true,
  });
  if (values.video !== undefined && !/^[\w-]{11}$/.test(values.video))
    throw new Error("--video expects a YouTube video id");
  const published = !!values.published;
  dependencies(published);
  const first = build(published);
  if (command === "build") return;
  const { launch } = await import("./live.mjs");
  const browser = await launch(output, first, values);
  if (command === "smoke") {
    try {
      await browser.check();
    } finally {
      await browser.close();
    }
    return;
  }
  let running = false;
  let pending = false;
  let stopped = false;
  let timer;
  async function rebuild() {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      await browser.reload(build(published));
    } catch (error) {
      console.error("Rebuild failed. Watching for corrections.", error.message);
    } finally {
      running = false;
      if (pending) {
        pending = false;
        changed();
      }
    }
  }
  function changed() {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 220);
  }
  const inputs = paths(root, [
    "src",
    "pages",
    "public",
    "_locales",
    "manifest.json",
    "extension.config.js",
    "tooling/compile-theme.ts",
  ]);
  if (!published) {
    inputs.push(...rustInputs, ...compilerInputs, ...sharedInputs);
    if (!buildWeb) inputs.push(join(local, "js"));
  }
  const watchers = [];
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const watcher of watchers) watcher.close();
    clearTimeout(timer);
    await browser.close();
  };
  browser.onClose(stop);
  try {
    for (const path of new Set(inputs)) {
      watchers.push(
        watch(path, { recursive: true }, (_, file) => {
          if (!file?.replaceAll("\\", "/").includes("core/generated/")) changed();
        })
      );
    }
    console.log("Watching for edits. Ctrl+C to stop.");
  } catch (error) {
    await stop();
    throw error;
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
