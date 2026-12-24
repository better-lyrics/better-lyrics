import { applyThemeTransitions } from "@modules/ui/themeTransitions";
import { applyBackgroundTheme } from "@modules/ui/playerBackground";
import { configureAlbumColors, disposeAlbumColors } from "@modules/ui/mediaColors";
import { observeRendererCompatibility } from "@modules/ui/lyricsRenderer";
import { type PlaybackTheme, playbackTheme, setPlaybackTheme } from "@core/lyricsTheme/program";
import { CUSTOM_THEME_STYLE_ID } from "@braccato/core/constants";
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
import { mainView } from "@modules/ui/mainLyricsView";
import { publishSecondaryViews } from "@modules/ui/secondaryViews";
import { publishPictureInPictureLyrics } from "@modules/ui/pictureInPicture/lyricsPublisher";
import { logCore, logError } from "@core/logger";
import { compileForPlayback } from "@core/lyricsTheme/defaults";

let hasSubscribedToStyles = false;

let revision = 0;

export async function applyThemeSource(source: string): Promise<void> {
  const current = ++revision;
  const theme = await compileForPlayback(source, compileRicsToStyles);
  if (current === revision && theme) applyCustomStyles({ ...theme, stylized: playbackTheme.stylized });
}

export function setStylizedAnimations(enabled: boolean) {
  if (enabled !== (playbackTheme.stylized ?? true)) applyCustomStyles({ ...playbackTheme, stylized: enabled });
}

function applyAlbumColors(albumColors: PlaybackTheme["albumColors"]) {
  const theme = { ...playbackTheme, albumColors };
  setPlaybackTheme(theme);
  mainView.applyProgram(theme);
  applyKaraokeTheme(theme);
  publishPictureInPictureLyrics();
}

let hasWebGLView = false;

function albumColorsFor(source: PlaybackTheme) {
  // The browser may expose navigator.gpu even when device creation fails.
  const gpuOnly = source.usesAlbum === false && navigator.gpu && !hasWebGLView;
  return configureAlbumColors(gpuOnly ? "" : source.css, applyAlbumColors);
}

export function watchAlbumFallback() {
  const unsubscribe = observeRendererCompatibility(active => {
    if (hasWebGLView === active) return;
    hasWebGLView = active;
    const colors = albumColorsFor(playbackTheme);
    if (colors !== playbackTheme.albumColors) applyAlbumColors(colors);
  });
  return () => {
    unsubscribe();
    disposeAlbumColors();
  };
}

function applyCustomStyles(source: PlaybackTheme): void {
  applyBackgroundTheme(source);
  const theme = {
    ...source,
    albumColors: albumColorsFor(source),
  };
  const { css, rules } = theme;
  setPlaybackTheme(theme);
  applyThemeTransitions(css);
  if (!mainView.renderer) {
    let style = document.getElementById(CUSTOM_THEME_STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = CUSTOM_THEME_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }
  const needsLyricReload = mainView.applyProgram(theme);
  applyKaraokeTheme(theme);
  refreshInstrumentalFilter({ rules });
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
