import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, delimiter } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

export const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cargoBin = join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "bin");
if (existsSync(cargoBin)) process.env.PATH += delimiter + cargoBin;
export const sha = bytes => createHash("sha256").update(bytes).digest("hex");
export function run(cwd, command, args, env = {}) {
  execFileSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
}

function digest(paths) {
  const hash = createHash("sha256");
  function visit(file) {
    if (statSync(file).isDirectory()) {
      for (const name of readdirSync(file).sort()) visit(join(file, name));
    } else {
      hash
        .update(file)
        .update("\0")
        .update(sha(readFileSync(file)));
    }
  }
  for (const file of paths) visit(file);
  return hash.digest("hex");
}

export function prepare(name, inputs, outputs, build, rust = false) {
  const cache = join(root, "node_modules/.cache/blyrics");
  const stamp = join(cache, name);
  const tools = [];
  if (rust) {
    const cwd = dirname(inputs[0]);
    for (const tool of ["rustc", "wasm-pack", "cargo"]) {
      try {
        tools.push(execFileSync(tool, ["--version"], { cwd, encoding: "utf8" }));
      } catch {
        throw new Error("Cannot run " + tool + ". Install Rust and wasm-pack as described in CONTRIBUTING.md.");
      }
    }
    const lib = execFileSync("rustc", ["--print", "target-libdir", "--target", "wasm32-unknown-unknown"], {
      cwd,
      encoding: "utf8",
    }).trim();
    if (!existsSync(lib)) throw new Error("Missing Wasm target. Run rustup target add wasm32-unknown-unknown.");
  }
  const key = () =>
    sha(
      JSON.stringify([
        process.version,
        tools,
        process.env.RUSTFLAGS,
        process.env.CARGO_ENCODED_RUSTFLAGS,
        digest([fileURLToPath(import.meta.url), ...inputs]),
      ])
    );
  const before = key();
  const signature = () => before + ":" + digest(outputs);
  if (
    !process.env.BL_REBUILD &&
    existsSync(stamp) &&
    outputs.every(file => existsSync(file)) &&
    readFileSync(stamp, "utf8") === signature()
  ) {
    console.error(name + " up to date");
    return;
  }
  build();
  if (before !== key()) throw new Error(name + " changed during build. Run again.");
  mkdirSync(cache, { recursive: true });
  writeFileSync(stamp, signature());
}

export function prepareTheme(core = join(root, "node_modules/@braccato/core")) {
  const pkg = join(root, "theme-compiler/pkg");
  const bindings = ["lyrics_theme.js", "lyrics_theme.d.ts", "lyrics_theme_bg.wasm", "lyrics_theme_bg.wasm.d.ts"].map(
    name => join(pkg, name)
  );
  prepare(
    "theme-compiler",
    ["src", "Cargo.toml", "Cargo.lock"].map(file => join(root, "theme-compiler", file)),
    bindings,
    () => run(root, "wasm-pack", ["build", "theme-compiler", "--release", "--target", "web", "--no-pack", "--locked"]),
    true
  );
  const source = "public/css/themes/Default.rics";
  const settings = join(core, "dist/themeSettings.js");
  prepare(
    "default-theme",
    [
      ...bindings,
      settings,
      ...[source, "tooling/compile-theme.ts", "src/core/lyricsTheme", "package-lock.json", "tsconfig.json"].map(file =>
        join(root, file)
      ),
    ],
    [join(pkg, "defaultTheme.ts")],
    () => {
      // The Node compiler must use the same themeSettings as the browser bundle.
      const config = join(root, "node_modules/.cache/blyrics/theme-tsconfig.json");
      const paths = JSON.parse(readFileSync(join(root, "tsconfig.json"), "utf8")).compilerOptions.paths;
      paths["@braccato/core/themeSettings"] = [settings];
      writeFileSync(config, JSON.stringify({ compilerOptions: { baseUrl: root, paths } }));
      run(root, process.execPath, ["--import", "tsx", "tooling/compile-theme.ts", source, "--bundle-default"], {
        TSX_TSCONFIG_PATH: config,
      });
    }
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) prepareTheme();
