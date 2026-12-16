import { reloadLyrics } from "@core/appState";
import { decompressString, isCompressed } from "@core/compression";
import {
  compileRicsToStyles,
  getAppliedStoreThemeId,
  getLocalStorage,
  getSyncStorage,
  loadChunkedStyles,
} from "@core/storage";
import { refreshInstrumentalFilter } from "@modules/lyrics/lyrics";
import { applyKaraokeTheme } from "@modules/karaoke/karaokeView";
import { mainView } from "./mainLyricsView";
import { publishSecondaryViews } from "@modules/ui/secondaryViews";
import { logCore, logError } from "@core/logger";
import { migrateLetterWavePref, type LetterWavePref } from "@modules/settings/letterWave";

let hasSubscribedToStyles = false;
let letterWavePref: LetterWavePref = "auto";

// Position decides precedence: parseThemeConfig is last-wins. "auto" sits before
// the theme so the theme can override it (today's behaviour); "on"/"off" sit
// after, so the user's choice is the last word.
function withLetterWaveSetting(css: string): string {
  switch (letterWavePref) {
    case "on":
      return `${css}\n/* blyrics-letter-wave = true; */`;
    case "off":
      return `${css}\n/* blyrics-letter-wave = false; */`;
    default:
      return `/* blyrics-letter-wave = false; */\n${css}`;
  }
}

// A cold compiler load can finish after the user has picked another theme.
let revision = 0;

export async function applyThemeSource(source: string): Promise<void> {
  const current = ++revision;
  const css = await compileRicsToStyles(source);
  if (current === revision) applyCustomStyles(css);
}

/**
 * Hands a compiled theme to the side panel's view, which parses the `blyrics-*` config out of it,
 * applies the stylesheet to this document and reports whether the lines have to be built again.
 * Everything before this point is the extension's: where the theme was stored, whether it was
 * compressed, and compiling the RICS source it is written in.
 */
function applyCustomStyles(css: string | null): void {
  if (css === null) return;
  const themeCss = withLetterWaveSetting(css);
  const needsLyricReload = mainView.setTheme(themeCss);
  applyKaraokeTheme(themeCss);
  refreshInstrumentalFilter({ css: themeCss });
  publishSecondaryViews();

  if (needsLyricReload) {
    reloadLyrics();
  }
}

interface CSSStorageData {
  cssStorageType?: "sync" | "local" | "chunked";
  customCSS?: string;
  cssCompressed?: boolean;
}

function decompressStyles(css: string): string {
  return decompressString(css);
}

export async function getAndApplyCustomStyles(): Promise<void> {
  const raw = await getSyncStorage<{ letterWavePref?: string; isLetterWaveEnabled?: boolean }>([
    "letterWavePref",
    "isLetterWaveEnabled",
  ]);
  letterWavePref = migrateLetterWavePref(raw);

  try {
    const syncData = await getSyncStorage<CSSStorageData>(["cssStorageType", "customCSS", "cssCompressed"]);

    let css: string | null = null;
    let compressed = false;

    if (syncData.cssStorageType === "chunked") {
      css = await loadChunkedStyles();
      compressed = syncData.cssCompressed || false;
    } else if (syncData.cssStorageType === "local") {
      const localData = await getLocalStorage<CSSStorageData>(["customCSS", "cssCompressed"]);
      css = localData.customCSS ?? null;
      compressed = localData.cssCompressed || false;
    } else {
      css = syncData.customCSS ?? null;
      compressed = syncData.cssCompressed || false;
    }

    if (css) {
      if (compressed || isCompressed(css)) {
        css = decompressStyles(css);
      }
      await applyThemeSource(css);
    } else {
      await applyThemeSource("");
    }
  } catch (error) {
    logError(error);
    try {
      const chunkedStyles = await loadChunkedStyles();
      if (chunkedStyles) {
        const syncCompressedData = await getSyncStorage<CSSStorageData>(["cssCompressed"]);
        let css = chunkedStyles;
        if (syncCompressedData.cssCompressed || isCompressed(css)) {
          css = decompressStyles(css);
        }
        await applyThemeSource(css);
        return;
      }

      const localData = await getLocalStorage<CSSStorageData>(["customCSS", "cssCompressed"]);
      if (localData.customCSS) {
        let css = localData.customCSS;
        if (localData.cssCompressed || isCompressed(css)) {
          css = decompressStyles(css);
        }
        await applyThemeSource(css);
        return;
      }

      const syncData = await getSyncStorage<CSSStorageData>(["customCSS", "cssCompressed"]);
      if (syncData.customCSS) {
        let css = syncData.customCSS;
        if (syncData.cssCompressed || isCompressed(css)) {
          css = decompressStyles(css);
        }
        await applyThemeSource(css);
      }
    } catch (fallbackError) {
      logError(fallbackError);
    }
  }
}

async function handleStoreThemeChange(key: string, change: { oldValue?: any; newValue?: any }): Promise<void> {
  const themeId = key.replace("storeTheme:", "");

  if ((await getAppliedStoreThemeId()) !== themeId) return;

  const theme = change.newValue;
  if (!theme?.css) return;

  if (change.oldValue?.css === theme.css && change.oldValue?.version === theme.version) return;

  logCore("Store theme updated:", theme.title || themeId);
  await applyThemeSource(theme.css);
}

export function subscribeToCustomStyles(): void {
  if (hasSubscribedToStyles) {
    return;
  }
  hasSubscribedToStyles = true;

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if ((area === "sync" || area === "local") && changes.customCSS) {
      if (changes.customCSS.newValue) {
        let css = changes.customCSS.newValue as string;
        if (isCompressed(css)) {
          css = decompressStyles(css);
        }
        await applyThemeSource(css);
      } else {
        // Emptied, or moved to chunks: whatever is stored now is the theme, nothing included, so a
        // setting the last theme declared does not outlive it.
        await getAndApplyCustomStyles();
      }
    }

    if (area === "local") {
      for (const key of Object.keys(changes)) {
        if (key.startsWith("storeTheme:")) {
          await handleStoreThemeChange(key, changes[key]);
        }
      }
    }
  });
  getAndApplyCustomStyles();
}
