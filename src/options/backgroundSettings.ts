import {
  backgroundGroups,
  backgroundTheme,
  readBackgroundValues,
  type BackgroundValues,
} from "@core/backgroundSettings";
import { t } from "@core/i18n";
import { errorCore } from "@core/logger";
import { customCSSChanged, loadCustomCSS } from "@core/storage";
import { compileForPlayback } from "@core/lyricsTheme/defaults";
import { showModal } from "@/options/editor/ui/feedback";
import { artworkEntries, downloadArtworkCache, readArtworkCache } from "@/options/artworkCache";
import { initCardTabs } from "@/ui/cardTabs";
import { createModal } from "@/ui/modal";
import { toast } from "@/ui/toast";

const label = (key: string) => t("background_" + key);
function button(key: string) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "ui-button ui-button--compact";
  element.textContent = label(key);
  return element;
}
function note(key: string) {
  const text = document.createElement("p");
  text.className = "background-note";
  text.textContent = label(key);
  return text;
}
function confirmAction(name: string) {
  return showModal({
    title: label(name),
    message: label(name + "Hint"),
    confirmText: label(name),
    confirmDanger: true,
  });
}
function importJson(apply: (data: unknown) => Promise<void>) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw Error("File too large");
      await apply(JSON.parse(await file.text()));
      toast.success(label("imported"));
    } catch (error) {
      errorCore("Background import failed", error);
      toast.error(label("importFailed"));
    }
  };
  input.click();
}

function readShaderSettings(data: unknown) {
  if (!data || typeof data !== "object") throw Error("Invalid Shaders settings");
  // Shaders 2.0 exports use settings. Older files may be wrapped or flat.
  const raw = "settings" in data ? data.settings : "gradientSettings" in data ? data.gradientSettings : data;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Invalid Shaders settings");
  const source = raw as Record<string, unknown>;
  const settings = readBackgroundValues(source);
  const flags: Record<string, boolean> = {};
  if (typeof source.enabled === "boolean") flags.isGpuBackgroundEnabled = source.enabled;
  if (typeof source.enableAnimatedArt === "boolean") flags.isAnimatedAlbumArtEnabled = source.enableAnimatedArt;
  if (typeof source.hdr === "boolean") flags.isGpuBackgroundHdrEnabled = source.hdr;
  if (!Object.keys(settings).length && !Object.keys(flags).length) throw Error("No supported Shaders settings");
  return { settings, flags };
}

function cachePanel(panel: HTMLElement) {
  const stats = note("cache");
  const actions = document.createElement("div");
  actions.className = "background-actions";
  const load = button("importCache");
  const save = button("exportCache");
  const clear = button("clearCache");
  clear.classList.add("ui-button--danger-tint");
  actions.append(load, save, clear);
  panel.append(note("cacheHint"), stats, actions);
  async function refresh() {
    const entries = await artworkEntries();
    const count = Object.keys(entries).length;
    const kb = new Blob([JSON.stringify(entries)]).size / 1024;
    stats.textContent = t("background_cacheStats", [String(count), kb.toFixed(1)]);
    clear.disabled = save.disabled = !count;
  }
  load.onclick = () =>
    importJson(async data => {
      await chrome.storage.local.set(readArtworkCache(data));
      await refresh();
    });
  save.onclick = async () => {
    try {
      const entries = await artworkEntries();
      downloadArtworkCache(entries);
    } catch (error) {
      errorCore("Exporting artwork cache failed", error);
      toast.error(label("cacheFailed"));
    }
  };
  clear.onclick = async () => {
    if (await confirmAction("clearCache")) {
      try {
        await chrome.storage.local.remove(Object.keys(await artworkEntries()));
        await refresh();
      } catch (error) {
        errorCore("Clearing artwork cache failed", error);
        toast.error(label("cacheFailed"));
      }
    }
  };
  return () =>
    refresh().catch(error => {
      errorCore("Artwork cache unavailable", error);
      toast.error(label("cacheFailed"));
    });
}

export function initBackgroundSettings() {
  const trigger = document.getElementById("background-settings-btn")!;
  let open: (() => void) | undefined;
  trigger.addEventListener("click", () => {
    open ??= createSettingsDialog();
    open();
  });
}

function createSettingsDialog() {
  const overlay = document.getElementById("background-modal-overlay")!;
  const bar = overlay.querySelector<HTMLElement>(".ui-card__tabs")!;
  const body = overlay.querySelector<HTMLElement>(".ui-modal__body")!;
  const modal = createModal(overlay, { onClose: flush });
  window.addEventListener("pagehide", flush);
  let pending: number | undefined;
  const footer = overlay.querySelector<HTMLElement>(".ui-modal__foot")!;
  let values: BackgroundValues = {};
  let locks: BackgroundValues = {};
  let revision = 0;
  const updates: (() => void)[] = [];
  const refresh = () => {
    for (const update of updates) update();
  };
  const defaults = { isGpuBackgroundEnabled: true, isGpuBackgroundHdrEnabled: false, isAnimatedAlbumArtEnabled: true };
  async function save(next: BackgroundValues, flags: Record<string, boolean> = {}) {
    await chrome.storage.sync.set({ backgroundSettings: next, ...flags });
    for (const [id, value] of Object.entries(flags)) {
      (document.getElementById(id) as HTMLInputElement).checked = value;
    }
  }
  function flush() {
    if (pending === undefined) return;
    window.clearTimeout(pending);
    pending = undefined;
    void save(values).catch(error => {
      errorCore("Background settings unavailable", error);
      toast.error(label("saveFailed"));
      void load();
    });
  }
  function setValue(key: string, value?: number | boolean) {
    if (key in locks) return;
    const next = { ...values };
    if (value === undefined) delete next[key];
    else next[key] = value;
    values = next;
    refresh();
    // Keyboard repeats fire change on every step. Sync only the settled value.
    window.clearTimeout(pending);
    pending = window.setTimeout(flush, 400);
    if (typeof value !== "number") flush();
  }
  function section(name: string) {
    const tab = button(name);
    tab.className = "ui-card__tab";
    tab.dataset.tab = name;
    bar.append(tab);
    const panel = document.createElement("div");
    panel.className = "ui-panel";
    panel.dataset.panel = name;
    body.append(panel);
    return panel;
  }
  for (const [group, controls] of Object.entries(backgroundGroups)) {
    const panel = section(group);
    panel.append(note(group + "Hint"));
    for (const [name, control] of Object.entries(controls)) {
      if (!navigator.gpu && (name === "highlightGain" || name === "videoHdrDitheringScale")) continue;
      const row = document.createElement("div");
      row.className = "ui-row background-control";
      const caption = document.createElement("label");
      const input = document.createElement("input");
      input.id = "background-" + name;
      caption.htmlFor = input.id;
      const title = label(typeof control === "boolean" ? name : (control.label ?? name));
      caption.textContent = title;
      const badge = document.createElement("span");
      badge.className = "ui-badge";
      badge.textContent = label("theme");
      caption.append(badge);
      const output = document.createElement("output");
      output.htmlFor.add(input.id);
      const reset = button("reset");
      reset.classList.add("ui-button--ghost", "ui-button--icon");
      reset.textContent = "↺";
      reset.title = t("background_resetOne", title);
      reset.setAttribute("aria-label", reset.title);
      reset.onclick = () => setValue(name);
      row.append(caption);
      if (typeof control === "boolean") {
        const toggle = document.createElement("label");
        toggle.className = "ui-switch";
        input.type = "checkbox";
        input.role = "switch";
        input.className = "ui-switch__input";
        const track = document.createElement("span");
        track.className = "ui-switch__track";
        toggle.append(input, track);
        row.append(toggle);
      } else {
        input.type = "range";
        input.min = String(control.min);
        input.max = String(control.max);
        input.step = String(control.step);
        row.append(input, output);
      }
      row.append(reset);
      panel.append(row);
      const warning = name === "videoColorResponse" ? note("flashes") : undefined;
      if (warning) panel.append(warning);
      const display = (value: number | boolean) => {
        if (typeof control === "boolean") return;
        const formatted = control.unit === "%" ? Number((Number(value) * 100).toFixed(2)) + "%" : value + control.unit;
        output.value = control.unit === " fps" && !value ? label("native") : formatted;
        input.setAttribute("aria-valuetext", output.value);
        if (warning) warning.hidden = Number(value) >= 250;
      };
      input.oninput = () => display(input.valueAsNumber);
      input.onchange = () => setValue(name, typeof control === "boolean" ? input.checked : input.valueAsNumber);
      updates.push(() => {
        const locked = name in locks;
        input.disabled = locked;
        badge.hidden = !locked;
        reset.disabled = locked || !(name in values);
        const fallback = typeof control === "boolean" ? control : control.value;
        const inherited =
          name === "videoBrightness" || name === "kawarpBrightness" ? values.backgroundBrightness : undefined;
        const value = locks[name] ?? values[name] ?? inherited ?? fallback;
        if (typeof value === "boolean") input.checked = value;
        else {
          input.value = String(value);
          display(value);
          if (name === "backgroundFrameRate" && !(name in values) && !locked) {
            output.value = label("auto");
            input.setAttribute("aria-valuetext", output.value);
          }
        }
      });
    }
  }
  const settingsPanels = [...body.querySelectorAll<HTMLElement>(".ui-panel")];
  const refreshCache = cachePanel(section("cache"));
  const tabs = initCardTabs(overlay, {
    animateHeight: false,
    onChange: id => {
      body.scrollTop = 0;
      if (id === "cache") void refreshCache();
    },
  });
  async function load() {
    const ticket = ++revision;
    flush();
    footer.inert = true;
    for (const panel of settingsPanels) panel.inert = true;
    try {
      const [prefs, source] = await Promise.all([chrome.storage.sync.get("backgroundSettings"), loadCustomCSS()]);
      const theme =
        source === null
          ? null
          : await compileForPlayback(source, async css => {
              const { compileRicsToStyles } = await import("@core/lyricsTheme/compile");
              return compileRicsToStyles(css);
            });
      if (ticket !== revision) return;
      if (!theme) throw Error("Could not load the active theme");
      locks = backgroundTheme(theme);
      values = readBackgroundValues(prefs.backgroundSettings);
      refresh();
      footer.inert = false;
      for (const panel of settingsPanels) panel.inert = false;
    } catch (error) {
      if (ticket !== revision) return;
      errorCore("Background settings unavailable", error);
      toast.error(label("loadFailed"));
    }
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (!modal.isOpen()) return;
    if (area === "sync" && changes.backgroundSettings && pending === undefined) {
      values = readBackgroundValues(changes.backgroundSettings.newValue);
      refresh();
    }
    if (customCSSChanged(changes, area) || changes.themeName) void load();
  });
  document.getElementById("background-import")!.onclick = () => {
    flush();
    importJson(async data => {
      const { settings, flags } = readShaderSettings(data);
      const next = { ...values };
      for (const [name, value] of Object.entries(settings)) {
        if (!(name in locks)) next[name] = value;
      }
      await save(next, flags);
    });
  };
  document.getElementById("background-reset")!.onclick = async () => {
    if (!(await confirmAction("resetAll"))) return;
    window.clearTimeout(pending);
    pending = undefined;
    try {
      await save(Object.fromEntries(Object.entries(values).filter(([key]) => key in locks)), defaults);
    } catch (error) {
      errorCore("Resetting background settings failed", error);
      toast.error(label("saveFailed"));
    }
  };
  return () => {
    modal.open();
    tabs.place(true);
    void load();
    if (bar.querySelector('[data-tab="cache"][aria-selected="true"]')) void refreshCache();
  };
}
