import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dedupePopupBundle } from "./tooling/dedupePopupBundle.mjs";
import { rendererFiles } from "./tooling/rendererFiles.mjs";

const require = createRequire(import.meta.url);
const projectRoot = dirname(fileURLToPath(import.meta.url));
const localCore = process.env.BL_LOCAL_CORE;
const rendererRequire = localCore ? createRequire(join(localCore, "package.json")) : require;

const compilerRequire = localCore ? createRequire(join(localCore, "../theme-compiler/package.json")) : require;
const rendererStyles = ["variables.css", "lyrics.css", "stage.css"].map(name => {
  const output = `css/blyrics/${name}`;
  if (existsSync(join(projectRoot, "public", output))) throw new Error(`Duplicate renderer style: ${output}`);
  return [output, rendererRequire.resolve(`@braccato/core/styles/${name}`)];
});
const rendererAssets = [
  ...rendererFiles(rendererRequire.resolve("@braccato/core/wasm")),
  ["wasm/theme.wasm", compilerRequire.resolve("@braccato/theme-compiler/lyrics_theme_bg.wasm")],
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
const fontPaths = {
  arabic: "notosansarabic/v33/nwpCtLGrOAZMl5nJ_wfgRg3DrWFZWsnVBJ_sS6tlqHHFlj4wv4r4xA.woff2",
  armenian: "notosansarmenian/v47/ZgN7jOZKPa7CHqq0h37c7ReDUubm2SEdFXp7ig73qtTY5idbxZhVoDur.woff2",
  bengali: "notosansbengali/v33/Cn-fJsCGWQxOjaGwMQ6fIiMywrNJIky6nvd8BjzVMvJx2mc4I3mYvNY.woff2",
  cyrillic: "notosans/v42/o-0bIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjc5ardu2ui.woff2",
  "cyrillic-ext": "notosans/v42/o-0bIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjc5aPdu2ui.woff2",
  devanagari: "notosansdevanagari/v33/TuG7UUFzXI5FBtUq5a8bjKYTZjtRU6Sgv3NaV_SNmI0b8QQCQmHN5TV_9qo.woff2",
  ethiopic: "notosansethiopic/v50/7cHAv50vjIepfJVOZZgcpQ5B9FBTH9KGNfhSTgtoow1KVnIv4gckut2Q.woff2",
  georgian: "notosansgeorgian/v49/PlIVFke5O6RzLfvNNVSitxkr76PRHBC4Ytyq-Gof7PUs4S7zcGyUkdjo.woff2",
  greek: "notosans/v42/o-0bIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjc5a3du2ui.woff2",
  "greek-ext": "notosans/v42/o-0bIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjc5aLdu2ui.woff2",
  gujarati: "notosansgujarati/v27/wlpZgx_HC1ti5ViekvcxnhMlCVo3f5pv17ivlzsUB14gg1TMbXaYEL-C.woff2",
  gurmukhi: "notosansgurmukhi/v29/w8gyH3EvQP81sInb43inmyN9zZ7hb7ATbSWo4q8dJ74a3cVrSnsXn2CP.woff2",
  hebrew: "notosanshebrew/v50/or30Q7v33eiDljA1IufXTtVf7V6RvEEdhQlk0LlGxCyaePiWTNzENg.woff2",
  kannada: "notosanskannada/v32/8vIh7xs32H97qzQKnzfeXycxXZyUmySvZWItmf1fe6TVmgoD4F-Yo3w.woff2",
  khmer: "notosanskhmer/v29/ijwCs5roRME5LLRxjsRb-gssOenAyendxrgV2c-Zw-9vR1IFeh7j.woff2",
  lao: "notosanslao/v33/bx6QNx2Ol_ixgdYWLm9BwxM3NW6BOkuf763Clj73Cg46D6ELWw.woff2",
  "latin-ext": "notosans/v42/o-0bIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjc5aDdu2ui.woff2",
  malayalam: "notosansmalayalam/v29/sJov3K5XjsSdcnzn071rL37lpAOsUThnDZIfPdbeSNzVakglNOWE6zDy5A.woff2",
  sinhala: "notosanssinhala/v36/yMJ7MJBya43H0SUF_WmcBEEf4rQVO2P524V5N_MxQzQtb-t19Pqq4-E.woff2",
  tamil: "notosanstamil/v31/ieVp2YdFI3GCY6SyQy1KfStzYKZgzN1z4LKDbeZce-048cFpwEFI.woff2",
  telugu: "notosanstelugu/v30/0FlCVOGZlE2Rrtr-HmgkMWJNjJ5_RyT8o8c7fHkeg-esVARN5IjvvA.woff2",
  thai: "notosansthai/v29/iJWQBXeUZi_OHPqn4wq6hQ2_hbJ1xyN9wd43SofNWcdfKI2hX2g.woff2",
  vietnamese: "notosans/v42/o-0bIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjc5aHdu2ui.woff2",
};
const scriptFonts = {};
for (const [name, path] of Object.entries(fontPaths)) {
  const id = path.startsWith("notosans/") ? "noto-sans" : `noto-sans-${name}`;
  const dir = dirname(fontLicenses[id]);
  const { version } = JSON.parse(readFileSync(join(dir, "metadata.json"), "utf8"));
  if (!path.includes(`/${version}/`)) throw new Error(`Update the pinned Google Fonts URL for ${id}`);
  const bytes = readFileSync(join(dir, "files", `${id}-${name}-wght-normal.woff2`));
  const sha256 = createHash("sha256").update(bytes).digest("base64");
  scriptFonts[name] = { url: `https://fonts.gstatic.com/s/${path}`, sha256 };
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
  const dir = dirname(fontLicenses[family]);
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
    new compiler.webpack.DefinePlugin({
      __BL_WEBGL_BACKGROUND__: JSON.stringify(rendererAssets.some(([name]) => name === "wasm/background-gl.js")),
      __BL_GPU_BACKGROUND__: JSON.stringify(rendererAssets.some(([name]) => name === "wasm/background.js")),
    }).apply(compiler);
    compiler.hooks.thisCompilation.tap("EmitRendererStyles", compilation => {
      for (const [, path] of rendererAssets) compilation.fileDependencies.add(path);
      compilation.hooks.processAssets.tap(
        { name: "EmitRendererBinaries", stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          compilation.emitAsset(
            "fonts/lyrics/scripts-urls.json",
            new compiler.webpack.sources.RawSource(JSON.stringify(scriptFonts))
          );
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
    if (localCore) {
      const { name, exports } = rendererRequire("./package.json");
      if (name !== "@braccato/core") throw new Error("BL_LOCAL_CORE must point to packages/core-rs");
      const aliases = (rspackConfig.resolve.alias ??= {});
      aliases["@braccato/theme-compiler/web$"] = compilerRequire.resolve("@braccato/theme-compiler/web");
      for (const [key, entry] of Object.entries(exports)) {
        if (entry.import) aliases[name + key.slice(1) + "$"] = join(localCore, entry.import);
      }
    }
    const isCanaryRelease = process.env.RELEASE_TYPE === "canary";
    const isDevelopment = rspackConfig.mode !== "production";
    const shouldBuildSourcemaps = isDevelopment || process.env.SOURCEMAPS_ENABLED === "true";

    rspackConfig.module.rules.push({ test: /[\\/]js[\\/](?:fallback|fonts)\.js$/, parser: { url: false } });
    rspackConfig.module.rules.push({ test: /lyricFontCache\.ts$/, parser: { dynamicImportMode: "eager" } });
    rspackConfig.plugins.push(emitRendererStyles, versionStylesheetImports);
    rspackConfig.module.rules.push({ test: /(?:braccato_core_rs|lyrics_theme)\.js$/, parser: { url: false } });

    if (!isDevelopment) {
      console.log(
        "\x1b[31m[BetterLyrics]\x1b[0m Building for",
        isCanaryRelease ? "canary release" : "standard release"
      );

      // Keep translator notes and examples in the source catalogs only. The browser
      // and our locale override both read the message and placeholder content.
      rspackConfig.plugins.push({
        apply: compiler => {
          compiler.hooks.emit.tap("MinifyLocales", compilation => {
            for (const { name, source } of compilation.getAssets()) {
              if (!name.startsWith("_locales/") || !name.endsWith("/messages.json")) continue;
              const messages = JSON.parse(source.source());
              for (const entry of Object.values(messages)) {
                delete entry.description;
                for (const placeholder of Object.values(entry.placeholders ?? {})) delete placeholder.example;
              }
              compilation.updateAsset(name, new compiler.webpack.sources.RawSource(JSON.stringify(messages)));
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
