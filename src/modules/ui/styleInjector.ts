import { applyThemeTransitions } from "@modules/ui/themeTransitions";
import { applyBackgroundTheme } from "@modules/ui/playerBackground";
import { configureAlbumColors, disposeAlbumColors } from "@modules/ui/mediaColors";
import { observeRendererCompatibility } from "@modules/ui/lyricsRenderer";
import { type PlaybackTheme, playbackTheme, setPlaybackTheme } from "@core/lyricsTheme/program";
import { CUSTOM_THEME_STYLE_ID } from "@braccato/core/constants";
import { reloadLyrics } from "@core/appState";
import { decompressPayload } from "@core/compression";
import { compileRicsToStyles } from "@core/lyricsTheme/compile";
import { customCSSChanged, getAppliedStoreThemeId, loadCustomCSS } from "@core/storage";
import { refreshInstrumentalFilter } from "@modules/lyrics/lyrics";
import { applyKaraokeTheme } from "@modules/karaoke/karaokeView";
import { publishSerialDisplay } from "@modules/serialDisplay/serialDisplay";
import { mainView } from "@modules/ui/mainLyricsView";
import { publishSecondaryViews } from "@modules/ui/secondaryViews";
import { publishPictureInPictureLyrics } from "@modules/ui/pictureInPicture/lyricsPublisher";
import { logCore, logError } from "@core/logger";
import { compileForPlayback } from "@core/lyricsTheme/defaults";

let hasSubscribedToStyles = false;

let revision = 0;

async function applyThemeSource(input: string | Promise<string | null>): Promise<void> {
  // A new edit can arrive while the old theme is still loading or decompressing.
  const current = ++revision;
  const source = typeof input === "string" ? input : await input;
  if (source === null || current !== revision) return;
  const theme = await compileForPlayback(source, compileRicsToStyles);
  if (current !== revision || !theme) return;
  applyCustomStyles({ ...theme, stylized: playbackTheme.stylized });
  if (mainView.renderer) mainView.relayout();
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
  publishSerialDisplay();
}

let hasWebGLView = false;

function albumColorsFor(source: PlaybackTheme) {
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
    if (customCSSChanged(changes, area)) {
      // Each tab receives the save directly, including edits to an existing chunked theme.
      const value = changes.customCSS?.newValue;
      const source = typeof value === "string" && value ? decompressPayload(value) : loadCustomCSS();
      await applyThemeSource(source).catch(logError);
    }

    if (area === "local") {
      for (const key of Object.keys(changes)) {
        if (key.startsWith("storeTheme:")) {
          await handleStoreThemeChange(key, changes[key]);
        }
      }
    }
  });
  void applyThemeSource(loadCustomCSS()).catch(logError);
}
