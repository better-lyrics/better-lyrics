/**
 * Handles runtime messages from extension components.
 * Processes style updates for YouTube Music tabs and settings updates.
 *
 * @param {Object} request - The message request object
 * @param {string} request.action - The action type ('applyStyles' or 'updateSettings')
 * @param {string} [request.ricsSource] - RICS source code for applyStyles action
 * @param {Object} [request.settings] - Settings object for updateSettings action
 */

import { buildStoreThemeContent, saveCustomCss } from "@core/customCss";
import { initDeviceKeyOwner, maintainIdentity } from "@core/keyIdentity";
import { getAppliedStoreThemeId, getLocalStorage, getSyncStorage } from "@core/storage";
import { initBackgroundAuth } from "@modules/auth/backgroundAuth";
import {
  getInstalledStoreThemes,
  getInstalledTheme,
  installSymlinkedThemeFromMarketplace,
  performSilentUpdates,
  performUrlThemeUpdates,
  setActiveStoreTheme,
} from "./store/themeStoreManager";
import { initIdentityBackupWatcher, initIdentityFileDownloads } from "@/options/identityBackup";
import { fetchAllStoreThemes } from "./store/themeStoreService";
import { logBackground, warnBackground } from "@core/logger";

const THEME_UPDATE_ALARM = "theme-update-check";
const UPDATE_INTERVAL_MINUTES = 360; // 6 hours
const IDENTITY_UPKEEP_ALARM = "identity-device-key";

// -- Symlinked Theme Migration --------------------------

const SYMLINKED_MIGRATION_KEY = "symlinkedMigrationVersion";
const SYMLINKED_MIGRATION_VERSION = 1;

const SYMLINKED_THEME_MAP: Record<string, string> = {
  Minimal: "minimal",
  "Dynamic Background": "dynamic-background",
  "Apple Music": "apple-music",
};

async function migrateSymlinkedThemes(): Promise<void> {
  try {
    const result = await getLocalStorage<{ [SYMLINKED_MIGRATION_KEY]?: number }>([SYMLINKED_MIGRATION_KEY]);
    if ((result[SYMLINKED_MIGRATION_KEY] ?? 0) >= SYMLINKED_MIGRATION_VERSION) return;

    const syncData = await getSyncStorage<{ themeName?: string }>(["themeName"]);
    const themeName = syncData.themeName;

    if (themeName && !themeName.startsWith("store:")) {
      const storeId = SYMLINKED_THEME_MAP[themeName];
      if (storeId) {
        logBackground(`Migrating symlinked theme: ${themeName} → store:${storeId}`);
        await chrome.storage.sync.set({ themeName: `store:${storeId}` });
        await setActiveStoreTheme(storeId);
        const installed = await installSymlinkedThemeFromMarketplace(storeId);
        if (!installed) {
          await chrome.storage.sync.set({ themeName });
          await chrome.storage.sync.remove("activeStoreTheme");
          return;
        }
        await saveCustomCss(buildStoreThemeContent(installed.title, installed.creators, installed.css));
        logBackground(`Migrated active theme: ${themeName} → store:${storeId}`);
      }
    }

    await chrome.storage.local.set({ [SYMLINKED_MIGRATION_KEY]: SYMLINKED_MIGRATION_VERSION });
  } catch (err) {
    warnBackground("Symlinked themes migration failed:", err);
  }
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

    if (theme?.css) {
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
    const storeThemes = await fetchAllStoreThemes();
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

// -- Identity --------------------------

async function upkeepIdentity(force: boolean): Promise<void> {
  try {
    const retryAt = await maintainIdentity(force);
    if (retryAt !== null) chrome.alarms.create(IDENTITY_UPKEEP_ALARM, { when: retryAt });
  } catch (err) {
    warnBackground("Identity upkeep failed:", err);
  }
}

// -- Lifecycle --------------------------

chrome.runtime.onInstalled.addListener(async () => {
  void upkeepIdentity(true);
  setupThemeUpdateAlarm();
  await migrateSymlinkedThemes();
  await resyncAppliedThemeCss();
  checkAndApplyThemeUpdates();
});

chrome.runtime.onStartup.addListener(async () => {
  void upkeepIdentity(false);
  setupThemeUpdateAlarm();
  await migrateSymlinkedThemes();
  await resyncAppliedThemeCss();
  checkAndApplyThemeUpdates();
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === THEME_UPDATE_ALARM) {
    checkAndApplyThemeUpdates();
  } else if (alarm.name === IDENTITY_UPKEEP_ALARM) {
    void upkeepIdentity(false);
  }
});

chrome.runtime.onMessage.addListener(request => {
  if (request.action === "applyStyles") {
    chrome.tabs.query({ url: "*://music.youtube.com/*" }, tabs => {
      tabs.forEach(tab => {
        if (tab.id != null) {
          chrome.tabs.sendMessage(tab.id, { action: "applyStyles", ricsSource: request.ricsSource }).catch(err => {
            warnBackground(`Failed to send message to tab ${tab.id}:`, err);
          });
        }
      });
    });
  }
});

initDeviceKeyOwner();
initBackgroundAuth();
initIdentityBackupWatcher(error => warnBackground("Identity backup watcher failed:", error));
initIdentityFileDownloads(error => warnBackground("Identity download failed:", error));
