import { t } from "@core/i18n";
import { svgIcon } from "@/options/unison/icons";
import { type DropdownOption, filterOptions, shouldShowSearch } from "@/ui/dropdownFilter";
import { element } from "@/ui/element";
import { menuFocusIndex } from "@/ui/menuNavigation";
import { positionMenu, triggerBox } from "@/ui/menuPlacement";
import { quickDurationMs } from "@/ui/motion";
import { attachScrollFade } from "@/ui/scrollFade";

export type { DropdownOption } from "@/ui/dropdownFilter";

interface DropdownConfig {
  label: string;
  onChange: (value: string) => void;
  variant?: "inline" | "stretch" | "chip";
  searchPlaceholder?: string;
  noResultsLabel?: string;
  searchExtras?: (query: string, matches: DropdownOption[]) => DropdownOption[];
}

export interface Dropdown {
  root: HTMLElement;
  setOptions(options: DropdownOption[], value: string): void;
  setValue(value: string): void;
  getValue(): string;
  setHidden(hidden: boolean): void;
  setDisabled(disabled: boolean): void;
  destroy(): void;
}

const MENU_MIN_WIDTH_PX = 200;
let dropdownCount = 0;

export function createDropdown(config: DropdownConfig): Dropdown {
  const {
    label,
    onChange,
    variant = "inline",
    searchPlaceholder = t("ui_dropdownSearch"),
    noResultsLabel = t("ui_dropdownNoResults"),
    searchExtras,
  } = config;

  const root = element("div", `ui-dropdown${variant === "inline" ? "" : ` ui-dropdown--${variant}`}`);

  const trigger = element("button", "ui-dropdown__trigger");
  trigger.type = "button";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  const valueEl = element("span", "ui-dropdown__value");
  const chevron = svgIcon("chevronDown");
  chevron.classList.add("ui-dropdown__chevron");
  trigger.append(valueEl, chevron);
  root.appendChild(trigger);

  const menu = element("div", "ui-menu");
  const search = element("input", "ui-field ui-menu__search");
  search.type = "text";
  search.placeholder = searchPlaceholder;
  search.setAttribute("aria-label", searchPlaceholder);
  const list = element("div", "ui-menu__options");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", label);
  list.id = `ui-dropdown-list-${++dropdownCount}`;
  trigger.setAttribute("aria-controls", list.id);
  menu.appendChild(list);
  const listFade = attachScrollFade(list);

  let options: DropdownOption[] = [];
  let current = "";
  let isOpen = false;
  let closeTimer = 0;
  let openFrame = 0;

  // -- Rendering --------------------------

  const rows: ReturnType<typeof createOption>[] = [];
  let enabled: HTMLButtonElement[] = [];

  function renderValue(): void {
    const selected = options.find(option => option.value === current)?.label ?? current;
    if (valueEl.textContent !== selected || !trigger.hasAttribute("aria-label")) {
      valueEl.textContent = selected;
      trigger.setAttribute("aria-label", `${label}: ${selected}`);
    }
  }

  function setValue(value: string): void {
    current = value;
    renderValue();
    if (isOpen) refresh();
  }

  function createOption(option: DropdownOption) {
    const button = element("button", "ui-menu__option");
    button.type = "button";
    button.setAttribute("role", "option");
    button.tabIndex = -1;
    const text = document.createElement("span");
    const check = svgIcon("check");
    check.classList.add("ui-menu__check");
    button.append(text, check);
    const row = { button, text, option };
    button.addEventListener("click", () => {
      close(true);
      const picked = row.option;
      if (picked.value === current) return;
      if (!options.some(known => known.value === picked.value)) options = [...options, picked];
      setValue(picked.value);
      onChange(current);
    });
    return row;
  }

  function renderList(): void {
    const matches = filterOptions(options, search.value);
    const extras = search.value.trim() && searchExtras ? searchExtras(search.value, matches) : [];
    const shown = extras.length
      ? [...matches, ...extras.filter(extra => !matches.some(match => match.value === extra.value))]
      : matches;

    // Keep enough rows for clearing the query, and release obsolete search extras.
    const capacity = Math.max(options.length, shown.length);
    if (rows.length > capacity) rows.length = capacity;
    enabled = [];
    if (!shown.length) {
      list.replaceChildren(element("div", "ui-menu__empty", noResultsLabel));
      return;
    }

    const buttons = shown.map((option, index) => {
      const row = (rows[index] ??= createOption(option));
      row.option = option;
      const { button, text } = row;
      if (text.textContent !== option.label) text.textContent = option.label;
      if (button.dataset.value !== option.value) button.dataset.value = option.value;
      const selected = String(option.value === current);
      if (button.getAttribute("aria-selected") !== selected) button.setAttribute("aria-selected", selected);
      if (button.disabled !== Boolean(option.disabled)) {
        button.disabled = !!option.disabled;
        if (button.disabled) button.setAttribute("aria-disabled", "true");
        else button.removeAttribute("aria-disabled");
      }
      if (!button.disabled) enabled.push(button);
      return button;
    });

    if (list.childElementCount !== buttons.length || list.firstElementChild !== buttons[0]) {
      list.replaceChildren(...buttons);
    }
  }

  function syncSearch(): void {
    if (shouldShowSearch(options.length)) {
      if (!search.isConnected) menu.prepend(search);
      return;
    }
    search.remove();
    search.value = "";
  }

  function focusOption(value: string | undefined): void {
    const target =
      enabled.find(button => button.dataset.value === value) ??
      enabled.find(button => button.dataset.value === current) ??
      enabled[0];
    (target ?? (search.isConnected ? search : trigger)).focus({ preventScroll: true });
  }

  function refresh(): void {
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const option = focused instanceof HTMLButtonElement ? focused : null;
    const focusedValue = option?.dataset.value;
    syncSearch();
    renderList();
    place();
    if (
      focused &&
      (!menu.contains(document.activeElement) || option?.disabled || option?.dataset.value !== focusedValue)
    ) {
      focusOption(focusedValue);
    }
  }

  // -- Placement --------------------------

  function place(): void {
    const rect = triggerBox(trigger);
    menu.style.minWidth = `${Math.max(rect.width, MENU_MIN_WIDTH_PX)}px`;
    menu.style.width = variant === "stretch" ? `${rect.width}px` : "";
    positionMenu(menu, trigger, rect);
  }

  // -- Open / close --------------------------

  const onOutsidePointer = (event: PointerEvent): void => {
    const target = event.target as Node;
    if (!root.contains(target) && !menu.contains(target)) close(false);
  };
  const onViewportChange = (event: Event): void => {
    if (event.target instanceof Node && menu.contains(event.target)) return;
    if (isOpen) place();
  };

  function open(): void {
    window.clearTimeout(closeTimer);
    menu.classList.remove("is-closing");
    search.value = "";
    syncSearch();
    renderList();
    document.body.appendChild(menu);
    place();
    isOpen = true;
    trigger.setAttribute("aria-expanded", "true");
    openFrame = requestAnimationFrame(() => menu.classList.add("is-open"));
    document.addEventListener("pointerdown", onOutsidePointer, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, { capture: true, passive: true });
    const selected = list.querySelector<HTMLButtonElement>("[aria-selected=true]");
    if (selected) list.scrollTop = selected.offsetTop - list.clientHeight / 2 + selected.offsetHeight / 2;
    (search.isConnected ? search : (selected ?? enabled[0]))?.focus({ preventScroll: true });
  }

  function close(restoreFocus: boolean): void {
    if (!isOpen) return;
    isOpen = false;
    cancelAnimationFrame(openFrame);
    trigger.setAttribute("aria-expanded", "false");
    menu.classList.remove("is-open");
    menu.classList.add("is-closing");
    document.removeEventListener("pointerdown", onOutsidePointer, true);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, { capture: true });
    const duration = quickDurationMs();
    closeTimer = window.setTimeout(() => {
      menu.classList.remove("is-open", "is-closing");
      menu.remove();
    }, duration);
    if (restoreFocus) trigger.focus();
  }

  // -- Keyboard --------------------------

  trigger.addEventListener("click", () => (isOpen ? close(true) : open()));
  search.addEventListener("input", renderList);

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab" && isOpen) {
      trigger.focus();
      close(false);
      return;
    }
    if (event.key === "Enter" && document.activeElement === search) {
      event.preventDefault();
      enabled[0]?.click();
      return;
    }
    if (document.activeElement === search && (event.key === "Home" || event.key === "End")) return;
    const next = menuFocusIndex(event.key, enabled);
    if (next === undefined) return;
    event.preventDefault();
    if (isOpen) enabled[next]?.focus();
    else open();
  };
  root.addEventListener("keydown", onKeydown);
  menu.addEventListener("keydown", onKeydown);
  list.addEventListener("pointerdown", event => {
    if ((event.target as Element).closest("[role=option]")) event.preventDefault();
  });

  // -- API --------------------------

  return {
    root,
    setOptions(next, value) {
      options = next;
      setValue(value);
    },
    setValue,
    getValue: () => current,
    setHidden(hidden) {
      if (hidden) close(false);
      root.hidden = hidden;
    },
    setDisabled(disabled) {
      if (disabled) close(false);
      trigger.disabled = disabled;
    },
    destroy() {
      close(false);
      listFade.destroy();
      menu.remove();
      root.removeEventListener("keydown", onKeydown);
      root.remove();
    },
  };
}
