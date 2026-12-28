import { observeResize } from "@modules/ui/layout/layoutWidth";
import { element } from "@/ui/element";

const EDGE_INSET_PX = 5;
const GRAB_OFFSET_PX = 8;
const TEXT_INSET_PX = 12;
const TEXT_GAP_PX = 4;
const DRAG_THRESHOLD_PX = 2;

interface SliderOptions {
  id: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onInput?: (value: number) => void;
  onChange: (value: number) => void;
}

export interface Slider {
  element: HTMLElement;
  input: HTMLInputElement;
  set(value: number, text?: string): void;
  glide(): void;
}

/** The value sits inside the bar. Its position depends on the value alone, so hovering never moves it. */
export function createSlider({ id, min, max, step, format, onInput, onChange }: SliderOptions): Slider {
  const root = element("span", "ui-slider");
  const input = element("input", "ui-slider__input");
  input.type = "range";
  input.id = id;
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  const grab = element("span", "ui-slider__grab");
  const output = element("output", "ui-slider__value");
  output.htmlFor.add(id);
  root.append(input, grab, output);

  const place = (): void => {
    const width = root.clientWidth;
    if (!width) return;
    const edge = Math.round(((input.valueAsNumber - min) / (max - min)) * width);
    const grabLeft = Math.max(EDGE_INSET_PX, edge - GRAB_OFFSET_PX);
    const textRight = width - TEXT_INSET_PX;
    const meetsText = grabLeft + GRAB_OFFSET_PX + TEXT_GAP_PX > textRight - output.offsetWidth;
    const shift = meetsText ? Math.min(0, grabLeft - TEXT_GAP_PX - textRight) : 0;
    root.style.setProperty("--slider-edge", `${edge - width}px`);
    root.style.setProperty("--slider-grab", `${grabLeft}px`);
    root.style.setProperty("--slider-text", `${shift}px`);
  };

  const show = (text: string): void => {
    output.value = text;
    input.setAttribute("aria-valuetext", text);
    place();
  };

  const glide = (): void => root.classList.add("is-gliding");
  const stopGlide = (): void => root.classList.remove("is-gliding");

  let dragging: AbortController | undefined;
  input.addEventListener("pointerdown", ({ clientX }) => {
    dragging?.abort();
    dragging = new AbortController();
    const { signal } = dragging;
    const end = (): void => {
      dragging?.abort();
      dragging = undefined;
    };
    glide();
    window.addEventListener(
      "pointermove",
      event => {
        if (Math.abs(event.clientX - clientX) > DRAG_THRESHOLD_PX) stopGlide();
      },
      { signal }
    );
    window.addEventListener("pointerup", end, { signal });
    window.addEventListener("pointercancel", end, { signal });
  });
  input.addEventListener("keydown", stopGlide);
  input.addEventListener("input", () => {
    show(format(input.valueAsNumber));
    onInput?.(input.valueAsNumber);
  });
  input.addEventListener("change", () => onChange(input.valueAsNumber));

  observeResize([root, output], place);

  return {
    element: root,
    input,
    glide,
    set(value, text = format(value)) {
      if (dragging) return;
      input.value = String(value);
      show(text);
    },
  };
}
