import { t } from "@core/i18n";
import { element } from "@/ui/element";
import { swapText } from "@/ui/textSwap";

export type TriSwitchState = "off" | "auto" | "on";

const ORDER: TriSwitchState[] = ["off", "auto", "on"];

interface TriSwitchOptions {
  id: string;
  labelledBy: string;
  autoText?: () => string;
  onChange: (state: TriSwitchState) => void;
}

export interface TriSwitch {
  element: HTMLElement;
  state(): TriSwitchState;
  set(state: TriSwitchState): void;
}

export function createTriSwitch({ id, labelledBy, autoText, onChange }: TriSwitchOptions): TriSwitch {
  const group = element("span", "ui-switch-group");
  const status = element("span", "ui-switch-group__state ui-text-swap");
  status.setAttribute("aria-hidden", "true");
  const button = element("button", "ui-switch ui-switch--tri");
  button.type = "button";
  button.id = id;
  button.setAttribute("role", "slider");
  button.setAttribute("aria-labelledby", labelledBy);
  button.setAttribute("aria-valuemin", "0");
  button.setAttribute("aria-valuemax", String(ORDER.length - 1));
  group.append(status, button);

  let current: TriSwitchState = "auto";

  const stateText = (): string => {
    if (current === "auto") return autoText?.() ?? t("options_display_videoQualityAuto");
    return t(current === "on" ? "options_display_fullscreenControlsOn" : "options_display_fullscreenControlsOff");
  };

  const set = (state: TriSwitchState): void => {
    current = state;
    const text = stateText();
    button.dataset.state = state;
    button.setAttribute("aria-valuenow", String(ORDER.indexOf(state)));
    button.setAttribute("aria-valuetext", text);
    swapText(status, text);
  };

  const step = (delta: number, wrap: boolean): void => {
    const target = ORDER.indexOf(current) + delta;
    const next = wrap ? target % ORDER.length : Math.min(ORDER.length - 1, Math.max(0, target));
    if (ORDER[next] === current) return;
    set(ORDER[next]);
    onChange(current);
  };

  button.addEventListener("click", () => step(1, true));
  button.addEventListener("keydown", event => {
    if (event.key === "ArrowRight" || event.key === "ArrowUp") step(1, false);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") step(-1, false);
    else return;
    event.preventDefault();
  });

  set("auto");
  return { element: group, state: () => current, set };
}
