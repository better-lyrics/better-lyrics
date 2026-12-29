import "@/options/lyricFontCache";

import { buildStoreThemeContent, saveCustomCss } from "@core/customCss";
import { getAppliedStoreThemeId, getLocalStorage, getSyncStorage, purgeExpiredKeys } from "@core/storage";
import { isThemeCompatible } from "@/options/store/themeBuildResolver";
import { defaultTheme, getCustomThemes } from "@/options/themes";
import { parseProviderTtml } from "@modules/lyrics/providers/ttmlSource";
import { initBackgroundAuth } from "@modules/auth/backgroundAuth";
import {
  getInstalledStoreThemes,
  getInstalledTheme,
  clearActiveStoreTheme,
  performSilentUpdates,
  performUrlThemeUpdates,
} from "@/options/store/themeStoreManager";
import { initIdentityBackupWatcher, initIdentityFileDownloads } from "@/options/identityBackup";
import { fetchAllStoreThemes } from "@/options/store/themeStoreService";
import { logBackground, warnBackground } from "@core/logger";

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.action !== "parseTtml" || typeof message.xml !== "string") return;
  respond(parseProviderTtml(message.xml, message.songDurationMs));
});

const THEME_UPDATE_ALARM = "theme-update-check";
const UPDATE_INTERVAL_MINUTES = 360; // 6 hours

const retiredThemes = new Set([
  "Material Pulse",
  "Sunset FM",
  "Minimal",
  "Dynamic Background",
  "Apple Music",
  "Spotlight",
  "Even Better Lyrics Plus",
]);

async function migrateThemeSelection(): Promise<void> {
  const { themeName } = await getSyncStorage<{ themeName?: string }>(["themeName"]);
  if (!themeName) return;
  if (themeName.startsWith("store:")) {
    const installed = await getInstalledTheme(themeName.slice(6));
    if (!installed || isThemeCompatible(installed)) return;
  } else if (!retiredThemes.has(themeName) || (await getCustomThemes()).some(theme => theme.name === themeName)) {
    return;
  }
  const result = await saveCustomCss("");
  if (!result.success) {
    warnBackground("Failed to restore Default", result.error);
    return;
  }
  await chrome.storage.sync.set({ themeName: defaultTheme.name });
  await clearActiveStoreTheme();
}

// -- Applied Theme CSS Resync --------------------------

const THEME_CSS_RESYNC_KEY = "appliedThemeCssResyncVersion";
const THEME_CSS_RESYNC_VERSION = 1;

/** Heals installs that auto-updated before the write path was fixed. */
async function resyncAppliedThemeCss(): Promise<void> {
  try {
    const stored = await getLocalStorage<{ [THEME_CSS_RESYNC_KEY]?: number }>([THEME_CSS_RESYNC_KEY]);
    if ((stored[THEME_CSS_RESYNC_KEY] ?? 0) >= THEME_CSS_RESYNC_VERSION) return;

    const themeId = await getAppliedStoreThemeId();
    const theme = themeId ? await getInstalledTheme(themeId) : null;

    if (theme?.css && isThemeCompatible(theme)) {
      const result = await saveCustomCss(buildStoreThemeContent(theme.title, theme.creators, theme.css));
      if (!result.success) {
        warnBackground(`Failed to resync applied theme: ${theme.title}`, result.error);
        return;
      }
      logBackground(`Resynced applied theme: ${theme.title} v${theme.version}`);
    }

    await chrome.storage.local.set({ [THEME_CSS_RESYNC_KEY]: THEME_CSS_RESYNC_VERSION });
  } catch (err) {
    warnBackground("Applied theme resync failed:", err);
  }
}

async function checkAndApplyThemeUpdates(): Promise<void> {
  try {
    const installed = await getInstalledStoreThemes();
    if (installed.length === 0) return;

    logBackground("Checking for theme updates...");
    const storeThemes = await fetchAllStoreThemes(installed);
    const marketplaceUpdatedIds = await performSilentUpdates(storeThemes);
    const urlUpdatedIds = await performUrlThemeUpdates();
    const updatedIds = [...marketplaceUpdatedIds, ...urlUpdatedIds];

    if (updatedIds.length > 0) {
      logBackground(`Updated ${updatedIds.length} theme(s):`, updatedIds.join(", "));
    }
  } catch (err) {
    warnBackground("Theme update check failed:", err);
  }
}

function setupThemeUpdateAlarm(): void {
  chrome.alarms.get(THEME_UPDATE_ALARM, existingAlarm => {
    if (!existingAlarm) {
      chrome.alarms.create(THEME_UPDATE_ALARM, {
        delayInMinutes: 1,
        periodInMinutes: UPDATE_INTERVAL_MINUTES,
      });
      logBackground("Theme update alarm created");
    }
  });
}

async function initializeStorage(): Promise<void> {
  setupThemeUpdateAlarm();
  void purgeExpiredKeys();
  try {
    await migrateThemeSelection();
  } catch (error) {
    warnBackground("Theme selection migration failed", error);
  }
  await resyncAppliedThemeCss();
  await checkAndApplyThemeUpdates();
}

chrome.runtime.onInstalled.addListener(initializeStorage);
chrome.runtime.onStartup.addListener(initializeStorage);

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === THEME_UPDATE_ALARM) {
    void purgeExpiredKeys();
    checkAndApplyThemeUpdates();
  }
});

initBackgroundAuth();
initIdentityBackupWatcher(error => warnBackground("Identity backup watcher failed:", error));
initIdentityFileDownloads(error => warnBackground("Identity download failed:", error));
