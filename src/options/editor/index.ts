import { initI18n, loadLocaleOverride } from "@core/i18n";
import { initializeThemes } from "@/options/editor/themesUi";
import { openEditCSS } from "@/options/editor/ui/dom";
import { logEditor } from "@core/logger";
import { initTooltips } from "@/ui/tooltip";

export function initialize() {
  document.addEventListener("DOMContentLoaded", async () => {
    const [{ mountCodeEditor }] = await Promise.all([import("@/options/editor/codeEditor"), loadLocaleOverride()]);
    initI18n();
    initTooltips(document.body);
    logEditor("DOM loaded, initializing editor");
    mountCodeEditor();
    await initializeThemes();
    document.getElementById("edit-css-btn")?.addEventListener("click", openEditCSS);
    logEditor("Editor initialization complete");
  });
}
