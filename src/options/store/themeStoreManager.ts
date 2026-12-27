import { buildStoreThemeContent, saveCustomCss } from "@core/customCss";
import { getAppliedStoreThemeId, getLocalStorage, getSyncStorage } from "@core/storage";
import {
  fetchFullTheme,
  fetchSingleStoreTheme,
  fetchThemeCSS,
  resolveRegistryInstallUrls,
} from "@/options/store/themeStoreService";
import type { InstalledStoreTheme, StoreTheme, StoreThemeMetadata, ThemeSource } from "@/options/store/types";
import { isThemeCompatible } from "@/options/store/themeBuildResolver";
import { logStore, warnStore } from "@core/logger";

async function fetchCssFromUrl(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch CSS from ${url}: ${response.status}`);
  }
  return response.text();
}

export interface InstallOptions {
  source?: ThemeSource;
  sourceUrl?: string;
  branch?: string;
}

const THEME_INDEX_KEY = "storeThemeIndex";
const THEME_PREFIX = "storeTheme:";
const ACTIVE_STORE_THEME_KEY = "activeStoreTheme";

const LEGACY_STORAGE_KEY = "installedStoreThemes";

export function onStoreThemesChanged(invalidate: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[ACTIVE_STORE_THEME_KEY]) invalidate();
    if (area === "local" && Object.keys(changes).some(key => key === THEME_INDEX_KEY || key.startsWith(THEME_PREFIX))) {
      invalidate();
    }
  });
}

interface ThemeIndex {
  themeIds: string[];
}

async function getThemeIndex(): Promise<ThemeIndex> {
  const result = await getLocalStorage<{ [THEME_INDEX_KEY]?: ThemeIndex }>([THEME_INDEX_KEY]);
  return result[THEME_INDEX_KEY] || { themeIds: [] };
}

async function setThemeIndex(index: ThemeIndex): Promise<void> {
  await chrome.storage.local.set({ [THEME_INDEX_KEY]: index });
}

function getThemeStorageKey(themeId: string): string {
  return `${THEME_PREFIX}${themeId}`;
}

async function migrateFromLegacyStorage(): Promise<void> {
  const result = await getLocalStorage<{ [LEGACY_STORAGE_KEY]?: InstalledStoreTheme[] }>([LEGACY_STORAGE_KEY]);
  const legacyThemes = result[LEGACY_STORAGE_KEY];

  if (!legacyThemes || legacyThemes.length === 0) return;

  logStore(`Migrating ${legacyThemes.length} themes from legacy storage`);

  const themeIds: string[] = [];

  for (const theme of legacyThemes) {
    try {
      await chrome.storage.local.set({ [getThemeStorageKey(theme.id)]: theme });
      themeIds.push(theme.id);
    } catch (err) {
      warnStore(`Failed to migrate theme ${theme.id}:`, err);
    }
  }

  await setThemeIndex({ themeIds });
  await chrome.storage.local.remove(LEGACY_STORAGE_KEY);

  logStore(`Migration complete: ${themeIds.length} themes migrated`);
}

let migrationPromise: Promise<void> | null = null;

async function ensureMigrated(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = migrateFromLegacyStorage();
  }
  await migrationPromise;
}

export async function getInstalledStoreThemes(): Promise<InstalledStoreTheme[]> {
  await ensureMigrated();

  const index = await getThemeIndex();
  if (index.themeIds.length === 0) return [];

  const keys = index.themeIds.map(getThemeStorageKey);
  const result = await getLocalStorage<Record<string, InstalledStoreTheme | undefined>>(keys);

  const themes: InstalledStoreTheme[] = [];
  const validIds: string[] = [];

  for (const id of index.themeIds) {
    const theme = result[getThemeStorageKey(id)];
    if (theme) {
      themes.push(theme);
      validIds.push(id);
    }
  }

  if (validIds.length !== index.themeIds.length) {
    await setThemeIndex({ themeIds: validIds });
  }

  return themes;
}

export async function getCompatibleInstalledThemes(): Promise<InstalledStoreTheme[]> {
  return (await getInstalledStoreThemes()).filter(isThemeCompatible);
}

export async function getInstalledTheme(themeId: string): Promise<InstalledStoreTheme | null> {
  await ensureMigrated();
  const key = getThemeStorageKey(themeId);
  const result = await getLocalStorage<Record<string, InstalledStoreTheme | undefined>>([key]);
  return result[key] || null;
}

export class ThemeStorageFullError extends Error {
  constructor() {
    super("Cannot install theme: storage is full");
    this.name = "ThemeStorageFullError";
  }
}

export async function installTheme(theme: StoreTheme, options: InstallOptions = {}): Promise<InstalledStoreTheme> {
  await ensureMigrated();

  const isRegistryTheme = !!theme.commit && options.source !== "url";

  let css: string;

  if (isRegistryTheme) {
    // Authoritative resolution happens here at install time: ask store-api /resolve
    // (falling back to local builds[] then legacy) and re-derive the file URLs from
    // that path rather than reusing the listing-time URLs.
    const installUrls = await resolveRegistryInstallUrls(theme);
    css = await fetchCssFromUrl(installUrls.cssUrl);
  } else {
    const branch = options.branch;
    const cssResult = await fetchThemeCSS(theme.repo, branch);
    css = cssResult.css;
  }

  const installedTheme: InstalledStoreTheme = {
    id: theme.id,
    repo: theme.repo,
    title: theme.title,
    creators: theme.creators,
    css,
    installedAt: Date.now(),
    version: theme.version,
    source: options.source,
    sourceUrl: options.sourceUrl,
    branch: options.branch,
    description: theme.description,
    coverUrl: theme.coverUrl,
    imageUrls: theme.imageUrls,
    minVersion: theme.minVersion,
    tags: theme.tags,
    commit: theme.commit,
  };

  try {
    await chrome.storage.local.set({ [getThemeStorageKey(theme.id)]: installedTheme });
  } catch (err) {
    if (err instanceof Error && err.message.includes("QUOTA")) {
      throw new ThemeStorageFullError();
    }
    throw err;
  }

  const index = await getThemeIndex();
  if (!index.themeIds.includes(theme.id)) {
    index.themeIds.push(theme.id);
    await setThemeIndex(index);
  }

  return installedTheme;
}

export async function removeTheme(themeId: string): Promise<void> {
  await ensureMigrated();

  await chrome.storage.local.remove(getThemeStorageKey(themeId));

  const index = await getThemeIndex();
  index.themeIds = index.themeIds.filter(id => id !== themeId);
  await setThemeIndex(index);

  const activeTheme = await getActiveStoreTheme();
  if (activeTheme === themeId) {
    await clearActiveStoreTheme();
  }
}

export async function getActiveStoreTheme(): Promise<string | null> {
  const result = await getSyncStorage<{ [ACTIVE_STORE_THEME_KEY]?: string }>([ACTIVE_STORE_THEME_KEY]);
  return result[ACTIVE_STORE_THEME_KEY] || null;
}

export async function setActiveStoreTheme(themeId: string): Promise<void> {
  await chrome.storage.sync.set({ [ACTIVE_STORE_THEME_KEY]: themeId });
}

export async function clearActiveStoreTheme(): Promise<void> {
  await chrome.storage.sync.remove(ACTIVE_STORE_THEME_KEY);
}

export async function installMarketplaceTheme(id: string): Promise<InstalledStoreTheme | null> {
  const theme = await fetchSingleStoreTheme(id);
  if (!theme || !isThemeCompatible(theme)) return null;
  return installTheme(theme, { source: "marketplace" });
}

async function updateTheme(theme: StoreTheme, previous: InstalledStoreTheme): Promise<InstalledStoreTheme> {
  return installTheme(theme, {
    source: previous.source,
    sourceUrl: previous.sourceUrl,
    branch: previous.branch,
  });
}

/** Without this an update lands only in the record, so old CSS keeps rendering. */
async function syncAppliedThemeCss(theme: InstalledStoreTheme): Promise<void> {
  if ((await getAppliedStoreThemeId()) !== theme.id) return;

  await setActiveStoreTheme(theme.id);

  const result = await saveCustomCss(buildStoreThemeContent(theme.title, theme.creators, theme.css));
  if (!result.success) {
    warnStore(`Failed to re-apply theme after update: ${theme.title}`, result.error);
    return;
  }

  logStore(`Re-applied active theme after update: ${theme.title}`);
}

function shouldUpdate(previous: InstalledStoreTheme, next: StoreThemeMetadata, refreshCover = false): boolean {
  return isThemeCompatible(next) && (refreshCover || next.version !== previous.version || !isThemeCompatible(previous));
}

export async function performSilentUpdates(storeThemes: StoreTheme[]): Promise<string[]> {
  if (!storeThemes.length) return [];
  const available = new Map<string, StoreTheme>();
  for (const theme of storeThemes) {
    if (!available.has(theme.id)) available.set(theme.id, theme);
  }
  const updatedIds: string[] = [];

  for (const previous of await getInstalledStoreThemes()) {
    if (previous.source === "url") continue;
    const themeId = previous.id;
    const storeTheme = available.get(themeId);
    if (!storeTheme || !shouldUpdate(previous, storeTheme)) continue;
    available.delete(themeId);
    try {
      const updated = await updateTheme(storeTheme, previous);
      updatedIds.push(themeId);
      logStore(`Auto-updated theme: ${storeTheme.title} to v${storeTheme.version}`);

      await syncAppliedThemeCss(updated);
    } catch (err) {
      warnStore(`Failed to auto-update theme ${themeId}:`, err);
    }
  }

  return updatedIds;
}

async function updateUrlThemes(installed: InstalledStoreTheme[], refreshCovers: boolean): Promise<string[]> {
  const updatedIds: string[] = [];

  for (const theme of installed) {
    if (theme.source !== "url" || (refreshCovers && theme.coverUrl)) continue;
    try {
      const fullTheme = await fetchFullTheme(theme.repo, theme.branch, metadata =>
        shouldUpdate(theme, metadata, refreshCovers)
      );
      if (!fullTheme) continue;
      const updated = await updateTheme(fullTheme, theme);
      updatedIds.push(theme.id);
      await syncAppliedThemeCss(updated);
    } catch (err) {
      warnStore(`Failed to check/update URL theme ${theme.id}:`, err);
    }
  }

  return updatedIds;
}

export async function performUrlThemeUpdates(): Promise<string[]> {
  return updateUrlThemes(await getInstalledStoreThemes(), false);
}

export async function refreshUrlThemesMetadata(installed: InstalledStoreTheme[]): Promise<number> {
  return (await updateUrlThemes(installed, true)).length;
}
