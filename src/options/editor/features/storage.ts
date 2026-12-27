import { editableTheme } from "@core/lyricsTheme/defaults";
import { buildStoreThemeContent, saveCustomCss } from "@core/customCss";
import { customCSSChanged, getAppliedStoreThemeId, loadCustomCSS } from "@core/storage";
import { compatibilityMessage } from "@/options/store/compatibility";
import { isThemeCompatible } from "@/options/store/themeBuildResolver";
import { setActiveStoreTheme } from "@/options/store/themeStoreManager";
import type { InstalledStoreTheme } from "@/options/store/types";
import { editorStateManager } from "../core/state";
import { setThemeName, showThemeName, themeSourceToEditorSource } from "./themes";
import { t } from "@core/i18n";
import { errorEditor, logEditor, warnEditor } from "@core/logger";
import { toast } from "@/ui/toast";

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

export function finishSyncSave(save: number): void {
  editorStateManager.setIsSaving(false);
  // A later edit may already be waiting for its debounce.
  if (save === latestSave) editorStateManager.setIsUserTyping(false);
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

export async function applyStoreThemeComplete(theme: InstalledStoreTheme): Promise<boolean> {
  if (!isThemeCompatible(theme)) {
    toast.error(compatibilityMessage(theme.minVersion));
    return false;
  }
  const { id: themeId, css, title, creators, source } = theme;
  const themeContent = buildStoreThemeContent(title, creators, css);

  try {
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

      const renamed = namespace === "sync" && Object.hasOwn(changes, "themeName");
      if (renamed || customCSSChanged(changes, namespace)) await this.refreshEditor(renamed);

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

  private async refreshEditor(renamed: boolean): Promise<void> {
    if (editorStateManager.getIsSaving()) return;
    const revision = latestSave;
    if (renamed) await setThemeName();
    if (editorStateManager.getIsUserTyping()) return;

    await editorStateManager.queueOperation("storage", async () => {
      const source = await loadCustomCSS();
      // Another edit may have started while a large theme was decompressing.
      if (
        source === null ||
        revision !== latestSave ||
        editorStateManager.getIsSaving() ||
        editorStateManager.getIsUserTyping()
      )
        return;
      await editorStateManager.setEditorContent(editableTheme(source), "storage-change", !renamed);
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
      if (result.success) {
        logEditor("Store theme update synced to customCSS");
      }
    });
  }

  async loadInitialCSS(): Promise<void> {
    logEditor("Loading initial CSS");

    await editorStateManager.queueOperation("init", async () => {
      const css = editableTheme((await loadCustomCSS()) ?? "");
      logEditor(`Initial CSS loaded: ${css.length} bytes`);

      await editorStateManager.setEditorContent(css, "initial-load", false);
    });
  }
}

export const storageManager = new StorageManager();
