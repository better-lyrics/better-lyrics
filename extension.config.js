import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dedupePopupBundle } from "./tooling/dedupePopupBundle.mjs";

const require = createRequire(import.meta.url);
const projectRoot = dirname(fileURLToPath(import.meta.url));

const rendererStyles = ["variables.css", "lyrics.css", "stage.css"].map(name => {
  const output = `css/blyrics/${name}`;
  if (existsSync(join(projectRoot, "public", output))) throw new Error(`Duplicate renderer style: ${output}`);
  return [output, require.resolve(`@braccato/core/styles/${name}`)];
});
const rendererAssets = [
  ["wasm/renderer.wasm", require.resolve("@braccato/core/wasm")],
  ["wasm/theme.wasm", join(projectRoot, "theme-compiler/pkg/lyrics_theme_bg.wasm")],
];
const rendererPackage = dirname(require.resolve("@braccato/core/wasm"));
const dictionaries = join(rendererPackage, "dictionaries");
if (existsSync(dictionaries)) {
  rendererAssets.push(["fonts/lyrics/UNICODE-LICENSE.txt", join(dictionaries, "UNICODE-LICENSE.txt")]);
  for (const name of ["cjdict", "thaidict", "khmerdict", "laodict", "burmesedict"]) {
    rendererAssets.push([`fonts/lyrics/${name}.bin`, join(dictionaries, `${name}.bin`)]);
  }
}
const rendererDir = join(rendererPackage, "webgl");
if (existsSync(join(rendererDir, "braccato_gl.js"))) {
  for (const file of ["braccato_gl.js", "braccato_gl_bg.wasm"]) {
    rendererAssets.push([`wasm/${file}`, join(rendererDir, file)]);
  }
}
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

function buildFontSubsetPages(source) {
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

const slicePrefixes = {
  jp: "https://fonts.gstatic.com/s/notosansjp/v57/-F62fjtqLzI2JPCgQBnw7HFow2oe2EcP5pp0erwTqsSWs9Jezazjcb4",
  kr: "https://fonts.gstatic.com/s/notosanskr/v40/PbykFmXiEBPT4ITbgNA5Cgm20xz64px_1hVWr0wuPNGmlQNMEfD4",
  sc: "https://fonts.gstatic.com/s/notosanssc/v41/k3kXo84MPvpLmixcA63oeALhLOCT-xWNm8Hqd37g1OkDRZe7lR4sg1IzSy-MNbE9VH8V",
  tc: "https://fonts.gstatic.com/s/notosanstc/v40/-nF7OG829Oofr2wohFbTp9iFOkMQAewlpbGXhhyYs0QF3kPVyLylzU95vTq1Ltj5xQez1g",
};

for (const script of cjkFamilies) {
  const family = `noto-sans-${script}`;
  const dir = addFonts(family, []);
  const index = join(dir, "unicode.json");
  const prefix = slicePrefixes[script];
  const { version } = JSON.parse(readFileSync(join(dir, "metadata.json"), "utf8"));
  if (!prefix.includes(`/${version}/`)) throw new Error(`Update the pinned Google Fonts URL for ${family}`);
  rendererAssets.push([`fonts/lyrics/${script}.json`, index, buildFontSubsetPages]);
  rendererAssets.push([
    `fonts/lyrics/${script}-urls.json`,
    index,
    source => {
      const slices = {};
      for (const range of Object.keys(JSON.parse(source))) {
        if (!/^\[\d+\]$/.test(range)) continue;
        const number = range.slice(1, -1);
        const file = readFileSync(join(dir, "files", `${family}-${number}-wght-normal.woff2`));
        slices[number] = {
          url: `${prefix}.${number}.woff2`,
          sha256: createHash("sha256").update(file).digest("base64"),
        };
      }
      return JSON.stringify(slices);
    },
  ]);
}
const defaultThemePath = join(projectRoot, "public/css/themes/Default.rics");

// Emitted from the emit hook rather than from a processAssets stage so the CSS minimizer leaves
// them byte for byte as authored, which is how the copies under public/ arrive too.
const emitRendererStyles = {
  apply: compiler => {
    compiler.hooks.thisCompilation.tap("EmitRendererStyles", compilation => {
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
      compilation.fileDependencies.add(defaultThemePath);
      for (const [, path] of rendererStyles) compilation.fileDependencies.add(path);
    });

    compiler.hooks.emit.tap("EmitRendererStyles", compilation => {
      for (const [name, path] of rendererStyles) {
        compilation.emitAsset(name, new compiler.webpack.sources.RawSource(readFileSync(path)));
      }
      const contents = readFileSync(defaultThemePath);
      const asset = { source: () => contents, size: () => contents.length };
      const path = "css/themes/Default.rics";
      if (compilation.getAsset(path)) compilation.updateAsset(path, asset);
      else compilation.emitAsset(path, asset);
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

    rspackConfig.module.rules.push({ test: /[\\/]js[\\/](?:fallback|fonts)\.js$/, parser: { url: false } });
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
