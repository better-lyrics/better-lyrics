import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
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
// The synchronous entry stays small. Newer renderer packages also provide a
// second build that Chrome can compile asynchronously from a local asset.
const nativeText = Object.hasOwn(require("@braccato/core/package.json").exports, "./native/wasm");
const scriptFonts = [
  [
    require.resolve("@fontsource-variable/noto-sans/LICENSE"),
    ["greek", "greek-ext", "cyrillic", "cyrillic-ext", "vietnamese", "latin-ext"],
  ],
  [require.resolve("@fontsource-variable/noto-sans-arabic/LICENSE"), ["arabic"]],
  [require.resolve("@fontsource-variable/noto-sans-hebrew/LICENSE"), ["hebrew"]],
  [require.resolve("@fontsource-variable/noto-sans-devanagari/LICENSE"), ["devanagari"]],
  [require.resolve("@fontsource-variable/noto-sans-thai/LICENSE"), ["thai"]],
];
const nativeAssets = () => {
  const assets = [["native/browser.wasm", require.resolve("@braccato/core/wasm")]];
  assets.push(["native/theme.wasm", join(projectRoot, "theme-compiler/pkg/lyrics_theme_bg.wasm")]);
  if (!nativeText) return assets;
  assets.push(["native/lyrics.wasm", require.resolve("@braccato/core/native/wasm")]);
  for (const [license, subsets] of scriptFonts) {
    const dir = dirname(license);
    const family = basename(dir);
    assets.push([`native/${family}-LICENSE.txt`, license]);
    for (const subset of subsets) {
      const path = join(dir, "files", `${family}-${subset}-wght-normal.woff2`);
      assets.push([`native/${subset}.woff2`, path]);
    }
  }
  return assets;
};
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
      const binaries = nativeAssets();
      for (const [, path] of binaries) compilation.fileDependencies.add(path);
      // Emit before the extension compatibility check inspects runtime URLs.
      compilation.hooks.processAssets.tap(
        { name: "EmitRendererBinaries", stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          for (const [name, path] of binaries) {
            compilation.emitAsset(name, new compiler.webpack.sources.RawSource(readFileSync(path)));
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

    // The published beta predates the optional native entry. Continue to
    // build the browser renderer alone until the dependency bump lands.
    if (!nativeText) {
      rspackConfig.resolve.alias = { ...rspackConfig.resolve.alias, "@braccato/core/native$": false };
    }
    rspackConfig.plugins.push(emitRendererStyles, versionStylesheetImports);
    // Both entry points receive packaged assets explicitly. Avoid a second
    // copy through wasm-bindgen's default module URL.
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
