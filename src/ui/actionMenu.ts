import { element } from "@/ui/element";
import { menuFocusIndex } from "@/ui/menuNavigation";
import { positionMenu, triggerBox } from "@/ui/menuPlacement";
import { prefersReducedMotion, quickDurationMs } from "@/ui/motion";
import { attachScrollFade } from "@/ui/scrollFade";

export interface ActionMenuItem {
  label: string;
  key?: string;
  content?: Node;
  disabled?: boolean;
  onSelect: () => void;
}

interface ActionMenuConfig {
  label: string;
  items: () => ActionMenuItem[] | Promise<ActionMenuItem[]>;
  emptyLabel?: string;
  className?: string;
  signal?: AbortSignal;
}

export interface ActionMenu {
  open(focus?: "first" | "last"): Promise<void>;
  refresh(): Promise<void>;
  close(restoreFocus?: boolean): void;
  isOpen(): boolean;
  destroy(): void;
}

let menuCount = 0;

export function createActionMenu(
  trigger: HTMLElement,
  { label, items, emptyLabel = "", className, signal }: ActionMenuConfig
): ActionMenu {
  const menu = element("div", className ? `ui-menu ${className}` : "ui-menu");
  const list = element("div", "ui-menu__options");
  list.setAttribute("role", "menu");
  list.setAttribute("aria-label", label);
  list.id = `ui-action-menu-${++menuCount}`;
  menu.appendChild(list);
  const listFade = attachScrollFade(list);

  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");

  let state: "closed" | "open" | "closing" = "closed";
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let openFrame = 0;
  let openSeq = 0;
  let destroyed = false;

  let buttons: HTMLButtonElement[] = [];
  let tabStop: HTMLButtonElement | undefined;

  const focusItem = (target: HTMLButtonElement | undefined): void => {
    if (target !== tabStop) {
      if (tabStop) tabStop.tabIndex = -1;
      if (target) target.tabIndex = 0;
      tabStop = target;
    }
    target?.focus({ preventScroll: false });
  };

  function createItem(entry?: ActionMenuItem): HTMLButtonElement {
    const item = element("button", "ui-menu__option");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
    if (!entry || entry.disabled) item.setAttribute("aria-disabled", "true");
    if (entry?.key) item.dataset.key = entry.key;
    if (entry?.content) {
      item.setAttribute("aria-label", entry.label);
      item.appendChild(entry.content);
    } else {
      item.textContent = entry?.label ?? emptyLabel;
    }
    if (entry) {
      item.addEventListener("click", () => {
        if (entry.disabled) return;
        close(true);
        entry.onSelect();
      });
    }
    return item;
  }

  function render(entries: ActionMenuItem[]): void {
    tabStop = undefined;
    buttons = entries.length ? entries.map(createItem) : [createItem()];
    list.replaceChildren(...buttons);
  }

  const onOutsidePointer = (event: PointerEvent): void => {
    const target = event.target as Node;
    if (!trigger.contains(target) && !menu.contains(target)) close(false);
  };
  const onViewportChange = (event: Event): void => {
    if (event.target instanceof Node && menu.contains(event.target)) return;
    if (state !== "open") return;
    if (!trigger.isConnected) close(false);
    else positionMenu(menu, trigger);
  };
  const onDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || state !== "open" || event.defaultPrevented) return;
    event.preventDefault();
    close(true);
  };

  async function open(focus: "first" | "last" = "first"): Promise<void> {
    if (destroyed || !trigger.isConnected) return;
    const seq = ++openSeq;
    const entries = await items();
    if (seq !== openSeq || destroyed || !trigger.isConnected) return;
    clearTimeout(closeTimer);
    menu.classList.remove("is-closing");
    render(entries);
    document.body.appendChild(menu);
    const rect = triggerBox(trigger);
    menu.style.minWidth = `${rect.width}px`;
    positionMenu(menu, trigger, rect);
    if (state !== "open") {
      state = "open";
      trigger.setAttribute("aria-expanded", "true");
      trigger.setAttribute("aria-controls", list.id);
      openFrame = requestAnimationFrame(() => menu.classList.add("is-open"));
      document.addEventListener("pointerdown", onOutsidePointer, true);
      document.addEventListener("keydown", onDocumentKeydown);
      window.addEventListener("resize", onViewportChange);
      window.addEventListener("scroll", onViewportChange, { capture: true, passive: true });
    }
    focusItem(focus === "last" ? buttons.at(-1) : buttons[0]);
  }

  async function refresh(): Promise<void> {
    if (state !== "open") return;
    const focused = document.activeElement as HTMLButtonElement;
    const focusWasInList = list.contains(focused);
    const index = buttons.indexOf(focused);
    const key = focused?.dataset?.key;
    const seq = ++openSeq;
    const entries = await items();
    if (seq !== openSeq || state !== "open") return;
    render(entries);
    positionMenu(menu, trigger);
    if (!focusWasInList) return;
    focusItem(
      buttons.find(item => key && item.dataset.key === key) ?? buttons[Math.min(Math.max(index, 0), buttons.length - 1)]
    );
  }

  function close(restoreFocus = false): void {
    openSeq++;
    if (state !== "open") return;
    state = "closing";
    cancelAnimationFrame(openFrame);
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    menu.classList.remove("is-open");
    menu.classList.add("is-closing");
    document.removeEventListener("pointerdown", onOutsidePointer, true);
    document.removeEventListener("keydown", onDocumentKeydown);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, { capture: true });
    closeTimer = setTimeout(
      () => {
        state = "closed";
        menu.classList.remove("is-closing");
        menu.remove();
      },
      prefersReducedMotion() ? 0 : quickDurationMs()
    );
    if (restoreFocus && trigger.isConnected) trigger.focus();
  }

  const onTriggerClick = (): void => {
    if (state === "open") close(true);
    else void open();
  };
  const onTriggerKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    void open(event.key === "ArrowUp" ? "last" : "first");
  };
  trigger.addEventListener("click", onTriggerClick);
  trigger.addEventListener("keydown", onTriggerKeydown);

  menu.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(false);
      trigger.focus();
      return;
    }
    const next = menuFocusIndex(event.key, buttons);
    if (next === undefined) return;
    event.preventDefault();
    focusItem(buttons[next]);
  });

  function destroy(): void {
    if (destroyed) return;
    close(false);
    destroyed = true;
    clearTimeout(closeTimer);
    listFade.destroy();
    menu.remove();
    trigger.removeEventListener("click", onTriggerClick);
    trigger.removeEventListener("keydown", onTriggerKeydown);
    trigger.removeAttribute("aria-haspopup");
    trigger.removeAttribute("aria-expanded");
  }
  signal?.addEventListener("abort", destroy, { once: true });

  return { open, refresh, close, isOpen: () => state === "open", destroy };
}
