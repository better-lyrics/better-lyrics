import { LOCALE_CODES } from "@core/generated/locales";
import { warnCore } from "@core/logger";

// -- Display Code Mapping --------------------------

const DISPLAY_CODE_MAP: Record<string, string> = {
  "zh-CN": "zh-Hans",
  "zh-TW": "zh-Hant",
};

// -- Supported Locales --------------------------

function getNativeName(code: string): string {
  const bcp47 = code.replace("_", "-");
  const displayCode = DISPLAY_CODE_MAP[bcp47] ?? bcp47;
  try {
    const name = new Intl.DisplayNames([displayCode], { type: "language" }).of(displayCode);
    if (!name) return code;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return code;
  }
}

export function localeOptions() {
  return LOCALE_CODES.map(value => ({ value, label: getNativeName(value) }));
}

const RETIRED_LOCALES: Record<string, string> = { pt: "pt_BR" };

export function resolveUiLanguage(saved: string): string {
  return RETIRED_LOCALES[saved] ?? saved;
}

// -- Locale Override Engine --------------------------

interface MessageEntry {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

let overrideMessages: Record<string, MessageEntry> | null = null;
let overrideLocale: string | null = null;

export function uiLocale(): string {
  return overrideLocale?.replace("_", "-") ?? navigator.language;
}

// A slow catalog must not overwrite a newer language choice.
let latestLocaleRead = 0;

export async function loadLocaleOverride(settings?: Promise<{ uiLanguage: string }>): Promise<boolean> {
  const read = ++latestLocaleRead;
  let locale: string | null = null;
  let messages: Record<string, MessageEntry> | null = null;
  try {
    const items = await (settings ?? chrome.storage.sync.get<{ uiLanguage: string }>({ uiLanguage: "auto" }));
    locale = resolveUiLanguage(items.uiLanguage);
    if (locale && locale !== "auto" && read === latestLocaleRead) {
      const response = await fetch(chrome.runtime.getURL(`_locales/${locale}/messages.json`));
      if (response.ok) messages = await response.json();
      else warnCore(`Failed to load locale "${locale}": ${response.status}`);
    }
  } catch (e) {
    warnCore("Failed to load locale override", e);
  }
  if (read !== latestLocaleRead) return false;
  overrideMessages = messages;
  overrideLocale = messages ? locale : null;
  return true;
}

function resolveMessage(entry: MessageEntry, substitutions?: string | string[]): string {
  let result = entry.message;

  if (!entry.placeholders && !substitutions) return result;

  const subs = substitutions ? (Array.isArray(substitutions) ? substitutions : [substitutions]) : [];

  if (entry.placeholders) {
    for (const [name, def] of Object.entries(entry.placeholders)) {
      const resolved = def.content.replace(/\$(\d+)/g, (_, idx) => subs[parseInt(idx, 10) - 1] ?? "");
      result = result.replace(new RegExp(`\\$${name}\\$`, "gi"), () => resolved);
    }
  }

  return result;
}

export function t(key: string, substitutions?: string | string[]): string {
  if (overrideMessages) {
    const entry = overrideMessages[key];
    if (entry) return resolveMessage(entry, substitutions);
  }

  const message = chrome.i18n.getMessage(key, substitutions);
  return message || key;
}

let languageNames: { locale: string; names: Intl.DisplayNames } | undefined;

export function getLanguageDisplayName(langCode: string): string {
  try {
    const displayCode = DISPLAY_CODE_MAP[langCode] ?? langCode;
    const locale = uiLocale();
    if (languageNames?.locale !== locale) {
      languageNames = { locale, names: new Intl.DisplayNames([locale], { type: "language", fallback: "none" }) };
    }
    return languageNames.names.of(displayCode) ?? langCode;
  } catch (e) {
    warnCore(`Failed to get display name for "${langCode}":`, e);
    return langCode;
  }
}

// Consumers that cache resolved strings rather than calling t() at render time have to
// republish here, once the override has actually swapped, not from their own storage listener.
export function subscribeToLocaleChanges(signal: AbortSignal, onLocaleApplied: () => void): void {
  const changed = async (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "sync" || !changes.uiLanguage) return;
    if (!(await loadLocaleOverride()) || signal.aborted) return;
    injectI18nCssVars();
    onLocaleApplied();
  };
  chrome.storage.onChanged.addListener(changed);
  signal.addEventListener("abort", () => chrome.storage.onChanged.removeListener(changed), { once: true });
}

export function injectI18nCssVars(): void {
  const vars: Record<string, string> = {
    "--blyrics-text-ad-playing": t("lyrics_adPlaying"),
    "--blyrics-credits-label": t("lyrics_writtenBy"),
  };

  const root = document.documentElement;
  for (const [prop, value] of Object.entries(vars)) {
    root.style.setProperty(prop, `"${value}"`);
  }
}

export function initI18n(): void {
  const msgPattern = /__MSG_(\w+)__/g;

  const processNode = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE && node.textContent) {
      const newText = node.textContent.replace(msgPattern, (_, key) => t(key));
      if (newText !== node.textContent) {
        node.textContent = newText;
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      for (const attr of Array.from(el.attributes)) {
        if (attr.value.includes("__MSG_")) {
          attr.value = attr.value.replace(msgPattern, (_, key) => t(key));
        }
      }
      for (const child of Array.from(node.childNodes)) {
        processNode(child);
      }
    }
  };

  processNode(document.body);
  document.title = document.title.replace(msgPattern, (_, key) => t(key));
  document.body.classList.add("i18n-ready");
}
