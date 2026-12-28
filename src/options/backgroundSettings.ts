import {
  backgroundGroups,
  backgroundTheme,
  mergeBackground,
  readBackgroundValues,
  type BackgroundValues,
  type SliderControl,
} from "@core/backgroundSettings";
import { t } from "@core/i18n";
import { errorCore } from "@core/logger";
import { customCSSChanged, loadCustomCSS } from "@core/storage";
import { compileForPlayback } from "@core/lyricsTheme/defaults";
import { showModal } from "@/options/editor/ui/feedback";
import { artworkEntries, downloadArtworkCache, readArtworkCache } from "@/options/artworkCache";
import { formatBytes } from "@/options/formatBytes";
import { type IconKey, svgIcon } from "@/options/unison/icons";
import { initCardTabs } from "@/ui/cardTabs";
import { element } from "@/ui/element";
import { createModal } from "@/ui/modal";
import { createSlider } from "@/ui/slider";
import { swapText } from "@/ui/textSwap";
import { toast } from "@/ui/toast";
import { createTriSwitch, type TriSwitchState } from "@/ui/triSwitch";

const label = (key: string) => t("background_" + key);

const SHORT_LABELS: Record<string, string> = {
  backgroundBrightness: "Brightness",
  highlightGain: "hdrBoost",
  backgroundFrameRate: "frameRate",
  WarpIntensity: "warp",
  AnimationSpeed: "speed",
  BlurPasses: "blur",
  videoEnabled: "matchVideoColors",
  audioBeatThreshold: "threshold",
  audioSpeedMultiplier: "speed",
  kawarpAudioScaleBoost: "zoom",
  videoAudioResponsive: "audioResponsive",
  videoBeatSpeedMultiplier: "speed",
  videoBeatZoom: "zoom",
};
const ADVANCED = new Set([
  "videoDithering",
  "videoHdrDitheringScale",
  "videoBrightnessTransition",
  "videoBrightnessSampleSize",
  "videoBrightnessInterval",
  "videoSampleWidth",
  "videoSampleHeight",
  "videoFrameRate",
]);
const VIDEO_BEATS = "videoAudioResponsive";
const FLASH_SAFE_MS = 250;
function iconButton(key: string, icon: IconKey) {
  const button = element("button", "ui-button ui-button--header ui-button--icon");
  button.type = "button";
  button.dataset.tooltip = label(key);
  button.setAttribute("aria-label", label(key));
  button.append(svgIcon(icon));
  return button;
}
const CONFIRM_MESSAGES = { resetAll: "resetAllScope", clearCache: "clearCacheEffect" };
function confirmAction(name: keyof typeof CONFIRM_MESSAGES) {
  return showModal({
    title: label(name),
    message: label(CONFIRM_MESSAGES[name]),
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
  const card = element("div", "background-cache");
  const head = element("div", "background-cache__head");
  const load = iconButton("importCache", "importFile");
  const save = iconButton("exportCache", "exportFile");
  const clear = iconButton("clearCache", "trashOutline");
  clear.classList.add("ui-button--danger-tint");
  head.append(element("span", "background-cache__title", t("options_display_animatedAlbumArt")), load, save, clear);
  const facts = element("dl", "background-cache__facts");
  const fact = (key: string) => {
    const row = element("div", "background-cache__fact");
    const value = element("dd", "ui-text-swap");
    row.append(element("dt", "", label(key)), value);
    facts.append(row);
    return value;
  };
  const albums = fact("albums");
  const size = fact("size");
  card.append(head, facts);
  panel.append(card);
  async function refresh() {
    const entries = await artworkEntries();
    const count = Object.keys(entries).length;
    swapText(albums, String(count));
    swapText(size, formatBytes(count ? new Blob([JSON.stringify(entries)]).size : 0, 1));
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
  let theme: BackgroundValues = {};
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
  function changesNothing(key: string, value: number | boolean, fallback: number | boolean) {
    const { [key]: _own, ...others } = values;
    const without = mergeBackground(theme, others);
    const chosen = mergeBackground(theme, { ...others, [key]: value });
    return Object.entries(chosen).every(([name, result]) => result === (without[name] ?? fallback));
  }
  function setValue(key: string, value?: number | boolean) {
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
    const tab = element("button", "ui-card__tab", label(name));
    tab.type = "button";
    tab.dataset.tab = name;
    bar.append(tab);
    const panel = element("div", "ui-panel");
    panel.dataset.panel = name;
    body.append(panel);
    return panel;
  }
  function settingRow(name: string, controlName: string) {
    const row = element("div", "ui-row");
    const caption = element("label", "ui-row__label", label(SHORT_LABELS[controlName] ?? controlName));
    caption.id = `background-${name}-label`;
    caption.htmlFor = `background-${name}`;
    row.append(caption);
    return { row, caption };
  }
  function switchRow(name: string, fallback: boolean) {
    const { row, caption } = settingRow(name, name);
    const toggle = element("label", "ui-switch");
    const input = element("input", "ui-switch__input");
    input.type = "checkbox";
    input.role = "switch";
    input.id = `background-${name}`;
    input.setAttribute("aria-labelledby", caption.id);
    toggle.append(input, element("span", "ui-switch__track"));
    input.onchange = () => setValue(name, changesNothing(name, input.checked, fallback) ? undefined : input.checked);
    const choice = createTriSwitch({
      id: `background-${name}`,
      labelledBy: caption.id,
      autoText: () => label(theme[name] ? "themeOn" : "themeOff"),
      onChange: state => setValue(name, state === "auto" ? undefined : state === "on"),
    });
    updates.push(() => {
      const control = name in theme ? choice.element : toggle;
      if (!control.isConnected) {
        toggle.remove();
        choice.element.remove();
        row.append(control);
      }
      const own = values[name];
      const state: TriSwitchState = own === undefined ? "auto" : own ? "on" : "off";
      choice.set(state);
      input.checked = Boolean(own ?? fallback);
    });
    return row;
  }
  function sliderRow(name: string, control: SliderControl) {
    const { row, caption } = settingRow(name, control.label ?? name);
    const reset = element("button", "ui-button ui-button--ghost ui-button--icon background-reset");
    reset.type = "button";
    reset.dataset.tooltip = label("reset");
    reset.setAttribute("aria-label", t("background_resetOne", caption.textContent ?? ""));
    reset.append(svgIcon("reset"));
    const format = (value: number) => {
      if (control.unit === " fps" && !value) return label("native");
      if (control.unit === "%") return `${Number((value * 100).toFixed(2))}%`;
      return value + (control.unit === " %" ? "%" : control.unit);
    };
    const warning = name === "videoColorResponse" ? element("p", "background-warning", label("mayFlash")) : undefined;
    const warn = (value: number) => {
      if (warning) warning.hidden = value >= FLASH_SAFE_MS;
    };
    // An unset frame rate is automatic, while 0 follows every frame, so 0 stays a choice of its own.
    const isBase = (value: number) => name !== "backgroundFrameRate" && changesNothing(name, value, control.value);
    const slider = createSlider({
      id: `background-${name}`,
      min: control.min,
      max: control.max,
      step: control.step,
      format,
      onInput: value => {
        warn(value);
        reset.classList.toggle("is-shown", !isBase(value));
      },
      onChange: value => setValue(name, isBase(value) ? undefined : value),
    });
    reset.onclick = () => {
      slider.glide();
      setValue(name);
      slider.input.focus({ preventScroll: true });
    };
    caption.after(reset, slider.element);
    updates.push(() => {
      const value = Number(mergeBackground(theme, values)[name] ?? control.value);
      const automatic = name === "backgroundFrameRate" && !(name in values) && !(name in theme);
      slider.set(value, automatic ? label("auto") : undefined);
      reset.classList.toggle("is-shown", name in values);
      warn(value);
    });
    return warning ? [row, warning] : [row];
  }
  function advancedGroup() {
    const group = element("div", "");
    group.id = "background-advanced";
    group.hidden = true;
    const toggle = element("button", "ui-row background-advanced");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", group.id);
    const chevron = svgIcon("chevron");
    chevron.classList.add("ui-row__chevron");
    toggle.append(element("span", "ui-row__label", label("advanced")), chevron);
    toggle.onclick = () => {
      group.hidden = !group.hidden;
      toggle.setAttribute("aria-expanded", String(!group.hidden));
    };
    return { toggle, group };
  }
  function videoBeatsGroup() {
    const group = element("div", "");
    group.role = "group";
    const heading = element("span", "ui-section-label background-heading", label("video"));
    heading.id = "background-video-beats";
    group.setAttribute("aria-labelledby", heading.id);
    group.append(heading);
    return group;
  }
  for (const [group, controls] of Object.entries(backgroundGroups)) {
    if (group === "audio" && !("captureStream" in HTMLMediaElement.prototype)) continue;
    const panel = section(group);
    let target = panel;
    let advanced: ReturnType<typeof advancedGroup> | undefined;
    for (const [name, control] of Object.entries(controls)) {
      if (!navigator.gpu && (name === "highlightGain" || name === "videoHdrDitheringScale")) continue;
      if (name === VIDEO_BEATS) {
        target = videoBeatsGroup();
        panel.append(target);
      }
      const rows = typeof control === "boolean" ? [switchRow(name, control)] : sliderRow(name, control);
      if (ADVANCED.has(name)) {
        advanced ??= advancedGroup();
        advanced.group.append(...rows);
      } else target.append(...rows);
    }
    if (advanced) panel.append(advanced.toggle, advanced.group);
  }
  const settingsPanels = [...body.querySelectorAll<HTMLElement>(".ui-panel")];
  const refreshCache = cachePanel(section("cache"));
  const tabs = initCardTabs(overlay, {
    animateHeight: false,
    onChange: id => {
      body.scrollTop = 0;
      footer.classList.toggle("background-foot--off", id === "cache");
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
      const program =
        source === null
          ? null
          : await compileForPlayback(source, async css => {
              const { compileRicsToStyles } = await import("@core/lyricsTheme/compile");
              return compileRicsToStyles(css);
            });
      if (ticket !== revision) return;
      if (!program) throw Error("Could not load the active theme");
      theme = backgroundTheme(program);
      values = readBackgroundValues(prefs.backgroundSettings);
      refresh();
      footer.inert = false;
      for (const panel of settingsPanels) panel.inert = false;
    } catch (error) {
      if (ticket !== revision) return;
      errorCore("Background settings unavailable", error);
      toast.error(label("themeUnreadable"));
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
      await save({ ...values, ...settings }, flags);
    });
  };
  document.getElementById("background-reset")!.onclick = async () => {
    if (!(await confirmAction("resetAll"))) return;
    window.clearTimeout(pending);
    pending = undefined;
    try {
      await save({}, defaults);
    } catch (error) {
      errorCore("Resetting background settings failed", error);
      toast.error(label("saveFailed"));
    }
  };
  refresh();
  return () => {
    modal.open();
    tabs.place(true);
    void load();
    if (bar.querySelector('[data-tab="cache"][aria-selected="true"]')) void refreshCache();
  };
}
