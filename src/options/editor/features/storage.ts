import { editableTheme } from "@core/lyricsTheme/defaults";
import { decompressString, isCompressed } from "@core/compression";
import { buildStoreThemeContent, saveCustomCss } from "@core/customCss";
import { getAppliedStoreThemeId, getLocalStorage, getSyncStorage, loadChunkedStyles } from "@core/storage";
import { compatibilityMessage } from "@/options/store/compatibility";
import { isThemeCompatible } from "@/options/store/themeBuildResolver";
import { setActiveStoreTheme } from "@/options/store/themeStoreManager";
import type { InstalledStoreTheme } from "@/options/store/types";
import { editorStateManager } from "../core/state";
import { compileEditorTheme } from "@/options/editor/features/compiler";
import { setThemeName, showThemeName, themeSourceToEditorSource } from "./themes";
import { t } from "@core/i18n";
import { errorEditor, logEditor, warnEditor } from "@core/logger";
import { toast } from "@/ui/toast";

interface CSSStorageData {
  cssStorageType?: "sync" | "local" | "chunked";
  customCSS?: string | null;
  cssCompressed?: boolean;
}

async function loadCustomCSS(): Promise<string> {
  let css: string | null = null;
  let compressed = false;

  try {
    const syncData = await getSyncStorage<CSSStorageData>(["cssStorageType", "customCSS", "cssCompressed"]);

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
  } catch (error) {
    console.error("Error loading CSS:", error);
    try {
      const chunkedStyles = await loadChunkedStyles();
      if (chunkedStyles) {
        css = chunkedStyles;
        const syncCompressedData = await getSyncStorage<CSSStorageData>(["cssCompressed"]);
        compressed = syncCompressedData.cssCompressed || false;
      } else {
        const localData = await getLocalStorage<CSSStorageData>(["customCSS", "cssCompressed"]);
        if (localData.customCSS) {
          css = localData.customCSS;
          compressed = localData.cssCompressed || false;
        } else {
          const fallbackSyncData = await getSyncStorage<CSSStorageData>(["customCSS", "cssCompressed"]);
          css = fallbackSyncData.customCSS ?? null;
          compressed = fallbackSyncData.cssCompressed || false;
        }
      }
    } catch (fallbackError) {
      console.error("Fallback loading failed:", fallbackError);
    }
  }

  if (css && (compressed || isCompressed(css))) css = decompressString(css);
  return editableTheme(css ?? "");
}

const SAVE_TOAST_ID = "editor-save";
let saveToastOpen = false;
let latestSave = 0;

export function showSyncSaving(): number {
  latestSave++;
  if (!saveToastOpen) {
    saveToastOpen = true;
    toast.loading(t("options_editor_saving"), { id: SAVE_TOAST_ID });
  }
  return latestSave;
}

export function showSyncSuccess(save: number): void {
  if (!saveToastOpen || save !== latestSave) return;
  saveToastOpen = false;
  toast.success(t("options_nickname_status_saved"), { id: SAVE_TOAST_ID });
}

export function cancelSyncSaving(save: number): void {
  if (!saveToastOpen || save !== latestSave) return;
  saveToastOpen = false;
  toast.dismiss(SAVE_TOAST_ID);
}

export function showSyncError(error: unknown, save: number): void {
  if (save !== latestSave) return;
  saveToastOpen = false;
  const message = error instanceof Error ? error.message : "";
  const storageFull = message.includes("quota") || message.includes("QUOTA_BYTES");
  toast.error(t(storageFull ? "editor_alert_storageFull" : "editor_alert_saveFailed"), { id: SAVE_TOAST_ID });
}

export async function broadcastRICSToTabs(ricsSource: string, strategy: "local" | "sync" | "chunked"): Promise<void> {
  logEditor(`Broadcasting RICS to tabs, source length: ${ricsSource.length}, strategy: ${strategy}`);

  const { errors, lyrics } = await compileEditorTheme(ricsSource);
  if (errors.length) {
    if (lyrics) {
      warnEditor("Keeping the last valid lyrics theme", errors);
      return;
    }
    warnEditor("RICS validation failed, broadcasting anyway:", errors);
  }

  try {
    chrome.runtime
      .sendMessage({
        action: "applyStyles",
        ricsSource,
        storageType: strategy,
      })
      .then(() => {
        logEditor("Broadcast sent to background successfully");
      })
      .catch(error => {
        logEditor("Error broadcasting to background:", error);
      });
  } catch (err) {
    logEditor("broadcastRICSToTabs exception:", err);
  }
}

export async function applyStoreThemeComplete(theme: InstalledStoreTheme): Promise<boolean> {
  if (!isThemeCompatible(theme)) {
    toast.error(compatibilityMessage(theme.minVersion));
    return false;
  }
  const { id: themeId, css, title, creators, source } = theme;
  const themeContent = buildStoreThemeContent(title, creators, css);

  try {
    editorStateManager.incrementSaveCount();

    await chrome.storage.sync.set({ themeName: `store:${themeId}` });
    await setActiveStoreTheme(themeId);

    const saveResult = await saveCustomCss(themeContent);
    if (!saveResult.success) {
      throw new Error("Failed to save theme to storage");
    }

    const event = new CustomEvent("store-theme-applied", {
      detail: { themeId, css: themeContent, title, source },
    });
    document.dispatchEvent(event);

    await broadcastRICSToTabs(themeContent, saveResult.strategy || "sync");

    return true;
  } catch (err) {
    errorEditor("Failed to apply store theme:", err);
    return false;
  }
}

class StorageManager {
  private isInitialized = false;

  initialize(): void {
    if (this.isInitialized) {
      warnEditor("StorageManager already initialized");
      return;
    }

    logEditor("Initializing storage listeners");

    chrome.storage.onChanged.addListener(async (changes, namespace) => {
      logEditor(`Storage changed in ${namespace}:`, Object.keys(changes));

      if (Object.hasOwn(changes, "customCSS")) {
        await this.handleCSSChange(changes.customCSS);
      }

      if (Object.hasOwn(changes, "themeName")) {
        await this.handleThemeNameChange();
      }

      if (Object.hasOwn(changes, "customCSS_chunk_0")) {
        logEditor("Chunked CSS detected, handling as CSS change");
        await this.handleCSSChange(changes.customCSS_chunk_0);
      }

      if (namespace === "local") {
        for (const key of Object.keys(changes)) {
          if (key.startsWith("storeTheme:")) {
            const themeId = key.replace("storeTheme:", "");
            await this.handleIndividualThemeUpdate(
              themeId,
              changes[key] as { oldValue?: InstalledStoreTheme; newValue?: InstalledStoreTheme }
            );
          }
        }
      }
    });

    this.isInitialized = true;
    logEditor("Storage listeners initialized");
  }

  private async handleCSSChange(_change: any): Promise<void> {
    if (editorStateManager.getIsSaving()) {
      logEditor("Skipping CSS reload (save in progress)");
      return;
    }

    if (editorStateManager.getIsUserTyping()) {
      logEditor("Skipping CSS reload (user is typing)");
      return;
    }

    const saveCount = editorStateManager.getSaveCount();
    logEditor(`CSS change detected, saveCount: ${saveCount}`);

    if (saveCount > 0) {
      logEditor("Skipping CSS reload (saveCount > 0)");
      editorStateManager.decrementSaveCount();
      return;
    }

    logEditor("Loading CSS from storage");

    await editorStateManager.queueOperation("storage", async () => {
      const css = await loadCustomCSS();
      logEditor(`CSS loaded from storage: ${css.length} bytes`);

      await editorStateManager.setEditorContent(css, "storage-change");
    });
  }

  private async handleThemeNameChange(): Promise<void> {
    if (editorStateManager.getIsSaving()) {
      logEditor("Skipping theme reload (save in progress)");
      return;
    }

    if (editorStateManager.getIsUserTyping()) {
      logEditor("Skipping theme reload (user is typing)");
      await setThemeName();
      return;
    }

    logEditor("Theme name changed, reloading CSS");
    await setThemeName();

    await editorStateManager.queueOperation("storage", async () => {
      const css = await loadCustomCSS();
      logEditor(`CSS loaded from theme change: ${css.length} bytes`);
      await editorStateManager.setEditorContent(css, "theme-name-change", false);
    });
  }

  private async handleIndividualThemeUpdate(
    themeId: string,
    change: { oldValue?: InstalledStoreTheme; newValue?: InstalledStoreTheme }
  ): Promise<void> {
    if (editorStateManager.getIsSaving()) {
      logEditor("Skipping store theme reload (save in progress)");
      return;
    }

    if (editorStateManager.getIsUserTyping()) {
      logEditor("Skipping store theme reload (user is typing)");
      return;
    }

    if ((await getAppliedStoreThemeId()) !== themeId) return;

    const newTheme = change.newValue;
    if (!newTheme?.css || !newTheme?.title || !isThemeCompatible(newTheme)) return;

    if (change.oldValue?.version === newTheme.version && change.oldValue?.css === newTheme.css) {
      logEditor("Store theme unchanged, skipping");
      return;
    }

    const themeVersion = newTheme.version || "unknown";

    logEditor(`Store theme updated: ${newTheme.title} v${themeVersion}`);

    const themeContent = buildStoreThemeContent(newTheme.title, newTheme.creators, newTheme.css);
    const displayName = newTheme.version ? `${newTheme.title} (v${newTheme.version})` : newTheme.title;

    await editorStateManager.queueOperation("storage", async () => {
      await editorStateManager.setEditorContent(themeContent, "store-theme-update", false);

      editorStateManager.setCurrentThemeName(newTheme.title);
      const editorSource = themeSourceToEditorSource(newTheme.source);
      showThemeName(displayName, editorSource);

      const result = await saveCustomCss(themeContent);
      if (result.success && result.strategy) {
        await broadcastRICSToTabs(themeContent, result.strategy);
        logEditor("Store theme update synced to customCSS");
      }
    });
  }

  async loadInitialCSS(): Promise<void> {
    logEditor("Loading initial CSS");

    await editorStateManager.queueOperation("init", async () => {
      const css = await loadCustomCSS();
      logEditor(`Initial CSS loaded: ${css.length} bytes`);

      await editorStateManager.setEditorContent(css, "initial-load", false);
    });
  }
}

export const storageManager = new StorageManager();
