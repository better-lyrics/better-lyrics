import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dedupePopupBundle } from "./tooling/dedupePopupBundle.mjs";

const require = createRequire(import.meta.url);
const projectRoot = dirname(fileURLToPath(import.meta.url));

// The renderer's stylesheets ship inside @braccato/core, but they emit at the paths
// css/blyrics/index.css already imports, so the manifest and the two injection sites never learn
// that the sources moved.
//
// Copied rather than imported, because both injection sites fetch them by extension URL at runtime
// and css/blyrics/index.css imports them by name. A bundler import would inline them into a chunk,
// where nothing that consumes them can reach them.
// Resolved through the package's own `./styles/*.css` subpath rather than by appending `dist/styles`
// to its root, so this reads the contract the package publishes instead of the layout behind it.
const rendererStylesDir = dirname(require.resolve("@braccato/core/styles/lyrics.css"));
const rendererAssets = [
  ["wasm/renderer.wasm", require.resolve("@braccato/core/wasm")],
  ["wasm/theme.wasm", join(projectRoot, "theme-compiler/pkg/lyrics_theme_bg.wasm")],
];
const fontLicenses = {
  "noto-sans": require.resolve("@fontsource-variable/noto-sans/LICENSE"),
  "noto-sans-arabic": require.resolve("@fontsource-variable/noto-sans-arabic/LICENSE"),
  "noto-sans-armenian": require.resolve("@fontsource-variable/noto-sans-armenian/LICENSE"),
  "noto-sans-bengali": require.resolve("@fontsource-variable/noto-sans-bengali/LICENSE"),
  "noto-sans-devanagari": require.resolve("@fontsource-variable/noto-sans-devanagari/LICENSE"),
  "noto-sans-ethiopic": require.resolve("@fontsource-variable/noto-sans-ethiopic/LICENSE"),
  "noto-sans-georgian": require.resolve("@fontsource-variable/noto-sans-georgian/LICENSE"),
  "noto-sans-gujarati": require.resolve("@fontsource-variable/noto-sans-gujarati/LICENSE"),
  "noto-sans-gurmukhi": require.resolve("@fontsource-variable/noto-sans-gurmukhi/LICENSE"),
  "noto-sans-hebrew": require.resolve("@fontsource-variable/noto-sans-hebrew/LICENSE"),
  "noto-sans-jp": require.resolve("@fontsource-variable/noto-sans-jp/LICENSE"),
  "noto-sans-kannada": require.resolve("@fontsource-variable/noto-sans-kannada/LICENSE"),
  "noto-sans-khmer": require.resolve("@fontsource-variable/noto-sans-khmer/LICENSE"),
  "noto-sans-kr": require.resolve("@fontsource-variable/noto-sans-kr/LICENSE"),
  "noto-sans-lao": require.resolve("@fontsource-variable/noto-sans-lao/LICENSE"),
  "noto-sans-malayalam": require.resolve("@fontsource-variable/noto-sans-malayalam/LICENSE"),
  "noto-sans-sc": require.resolve("@fontsource-variable/noto-sans-sc/LICENSE"),
  "noto-sans-sinhala": require.resolve("@fontsource-variable/noto-sans-sinhala/LICENSE"),
  "noto-sans-tamil": require.resolve("@fontsource-variable/noto-sans-tamil/LICENSE"),
  "noto-sans-tc": require.resolve("@fontsource-variable/noto-sans-tc/LICENSE"),
  "noto-sans-telugu": require.resolve("@fontsource-variable/noto-sans-telugu/LICENSE"),
  "noto-sans-thai": require.resolve("@fontsource-variable/noto-sans-thai/LICENSE"),
};
const cjkFamilies = ["jp", "kr", "sc", "tc"];
const addFonts = (family, subsets) => {
  const license = fontLicenses[family];
  const dir = dirname(license);
  rendererAssets.push([`fonts/lyrics/${family}-LICENSE.txt`, license]);
  for (const subset of subsets) {
    rendererAssets.push([`fonts/lyrics/${subset}.woff2`, join(dir, "files", `${family}-${subset}-wght-normal.woff2`)]);
  }
  return dir;
};
addFonts("noto-sans", ["greek", "greek-ext", "cyrillic", "cyrillic-ext", "vietnamese", "latin-ext"]);
for (const family of Object.keys(fontLicenses)) {
  const script = family.slice("noto-sans-".length);
  if (script && !cjkFamilies.includes(script)) addFonts(family, [script]);
}
// Expand Fontsource's Unicode ranges once per build. A sparse set of
// 256-code-point pages keeps lookup constant time even for supplementary Han.
function fontIndex(source) {
  const pages = {};
  for (const [range, group] of Object.entries(JSON.parse(source))) {
    if (!/^\[\d+\]$/.test(range)) continue;
    const subset = Number(range.slice(1, -1));
    for (const code of group.split(",")) {
      const [first, last = first] = code.trim().replace(/^U\+/i, "").split("-");
      const end = Number.parseInt(last, 16);
      for (let point = Number.parseInt(first, 16); point <= end; point++) {
        const page = (pages[point >>> 8] ??= Array(256).fill(-1));
        page[point & 255] = subset;
      }
    }
  }
  return JSON.stringify(pages);
}

for (const script of cjkFamilies) {
  const family = `noto-sans-${script}`;
  const dir = addFonts(family, []);
  const index = join(dir, "unicode.json");
  rendererAssets.push([`fonts/lyrics/${script}.json`, index, fontIndex]);
  for (const range of Object.keys(JSON.parse(readFileSync(index, "utf8")))) {
    if (!/^\[\d+\]$/.test(range)) continue;
    const number = range.slice(1, -1);
    rendererAssets.push([
      `fonts/lyrics/${script}-${number}.woff2`,
      join(dir, "files", `${family}-${number}-wght-normal.woff2`),
    ]);
  }
}
const rendererStylesOutputDir = "css/blyrics";
const extensionStylesDir = join(projectRoot, "public", "css", "blyrics");
const bundledThemesDir = join(projectRoot, "public", "css", "themes");
const bundledThemes = () =>
  readdirSync(bundledThemesDir).filter(name => name.endsWith(".css") || name.endsWith(".rics"));

// Asserted flat because the emit is flat and css/blyrics/index.css imports by bare name. A subpath
// pattern matches across a slash, so the package may legally nest a stylesheet; this reads one level,
// so nesting one would drop it from the build. Failing loudly beats shipping lyrics with no styles.
const rendererStylesheets = () => {
  const entries = readdirSync(rendererStylesDir, { withFileTypes: true });

  const nested = entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
  if (nested.length > 0) {
    throw new Error(
      `[BetterLyrics] @braccato/core/dist/styles/ ships flat at ${rendererStylesOutputDir}/, so nothing may nest under it: ${nested.join(", ")}`
    );
  }

  const stylesheets = entries
    .filter(entry => entry.isFile() && entry.name.endsWith(".css"))
    .map(entry => ({ name: entry.name, path: join(rendererStylesDir, entry.name) }));

  // Both halves emit into one flat directory, so a shared basename is one asset overwriting the
  // other: the build report describes the file that lost and the artifact is the file that won.
  const shadowed = stylesheets.filter(({ name }) => existsSync(join(extensionStylesDir, name))).map(({ name }) => name);
  if (shadowed.length > 0) {
    throw new Error(
      `[BetterLyrics] ${shadowed.join(", ")} exists in both @braccato/core/dist/styles/ and public/${rendererStylesOutputDir}/, and both emit to ${rendererStylesOutputDir}/; rename one`
    );
  }

  return stylesheets;
};

// Emitted from the emit hook rather than from a processAssets stage so the CSS minimizer leaves
// them byte for byte as authored, which is how the copies under public/ arrive too.
const emitRendererStyles = {
  apply: compiler => {
    compiler.hooks.thisCompilation.tap("EmitRendererStyles", compilation => {
      // A stylesheet added or removed is a change to the directory, not to any file watch already
      // holds, so without this a new one never reaches a running watch.
      for (const [, path] of rendererAssets) compilation.fileDependencies.add(path);
      compilation.hooks.processAssets.tap(
        { name: "EmitRendererBinaries", stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          for (const [name, path, transform] of rendererAssets) {
            const contents = transform ? transform(readFileSync(path, "utf8")) : readFileSync(path);
            compilation.emitAsset(name, new compiler.webpack.sources.RawSource(contents));
          }
        }
      );
      compilation.contextDependencies.add(rendererStylesDir);
      compilation.contextDependencies.add(bundledThemesDir);
      for (const name of bundledThemes()) compilation.fileDependencies.add(join(bundledThemesDir, name));
      for (const { path } of rendererStylesheets()) {
        compilation.fileDependencies.add(path);
      }
    });

    compiler.hooks.emit.tap("EmitRendererStyles", compilation => {
      for (const { name, path } of rendererStylesheets()) {
        const contents = readFileSync(path);
        compilation.emitAsset(`${rendererStylesOutputDir}/${name}`, {
          source: () => contents,
          size: () => contents.length,
        });
      }
      for (const name of bundledThemes()) {
        const contents = readFileSync(join(bundledThemesDir, name));
        const asset = { source: () => contents, size: () => contents.length };
        const path = `css/themes/${name}`;
        if (compilation.getAsset(path)) compilation.updateAsset(path, asset);
        else compilation.emitAsset(path, asset);
      }
    });
  },
};

const versionStylesheetImports = {
  apply: compiler => {
    compiler.hooks.emit.tap("VersionStylesheetImports", compilation => {
      const { version, version_name } = JSON.parse(compilation.getAsset("manifest.json").source.source().toString());
      const cacheKey = encodeURIComponent(version_name ?? version);
      for (const { name, source } of compilation.getAssets()) {
        if (!name.endsWith(".css")) continue;
        const css = source.source().toString();
        const versioned = css.replace(
          /@import\s+(url\(\s*)?(["'])([^"']+)\2/g,
          (_, url = "", quote, path) => `@import ${url}${quote}${path}?v=${cacheKey}${quote}`
        );
        if (versioned === css) continue;
        compilation.updateAsset(name, new compiler.webpack.sources.RawSource(versioned));
      }
    });
  },
};

const linuxChromeSandbox = "/opt/google/chrome/chrome-sandbox";
if (process.platform === "linux" && existsSync(linuxChromeSandbox)) {
  process.env.CHROME_DEVEL_SANDBOX ??= linuxChromeSandbox;
}

const chromiumBrowser = {
  preferences: { theme: "dark" },
  persistProfile: true,
  excludeBrowserFlags: ["--hide-scrollbars", "--disable-component-extensions-with-background-pages"],
  startingUrl: "https://music.youtube.com/",
};

/** @type {import("extension").FileConfig} */
const config = {
  browser: {
    chrome: chromiumBrowser,
    // `--chromium-binary` selects this target, including the Brave development script.
    chromium: chromiumBrowser,
    firefox: {
      preferences: { theme: "dark" },
      persistProfile: true,
      excludeBrowserFlags: ["--hide-scrollbars", "--disable-component-extensions-with-background-pages"],
      startingUrl: "https://music.youtube.com/",
    },
  },
  commands: {
    dev: {
      browser: "chrome",
      polyfill: true,
    },
    start: {
      // Google rejects new sign-ins while `dev` holds the remote-debugging transport. `start` has no
      // CDP transport, so run it once per browser to authenticate that browser's persistent profile,
      // which `dev` then reuses. Target and profile stay unset here so `--browser` / `--chromium-binary`
      // pick the target and its matching managed profile (chrome-profile/dev, chromium-profile/dev).
      polyfill: true,
    },
    build: {
      polyfill: true,
    },
  },
  config: rspackConfig => {
    const isCanaryRelease = process.env.RELEASE_TYPE === "canary";
    const isDevelopment = rspackConfig.mode !== "production";
    const shouldBuildSourcemaps = isDevelopment || process.env.SOURCEMAPS_ENABLED === "true";

    rspackConfig.plugins.push(emitRendererStyles, versionStylesheetImports);
    rspackConfig.module.rules.push({ test: /(?:braccato_core_rs|lyrics_theme)\.js$/, parser: { url: false } });

    if (!isDevelopment) {
      console.log(
        "\x1b[31m[BetterLyrics]\x1b[0m Building for",
        isCanaryRelease ? "canary release" : "standard release"
      );

      // Minify locale JSON files for production builds.
      rspackConfig.plugins.push({
        apply: compiler => {
          compiler.hooks.emit.tap("MinifyLocales", compilation => {
            for (const [name, asset] of Object.entries(compilation.assets)) {
              if (name.startsWith("_locales/") && name.endsWith(".json")) {
                const minified = JSON.stringify(JSON.parse(asset.source()));
                compilation.assets[name] = {
                  source: () => minified,
                  size: () => minified.length,
                };
              }
            }
          });
        },
      });

      rspackConfig.plugins.push(dedupePopupBundle);
    }

    rspackConfig.devtool = shouldBuildSourcemaps ? "source-map" : false;
    return rspackConfig;
  },
};

export default config;
