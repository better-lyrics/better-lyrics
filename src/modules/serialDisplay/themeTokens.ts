import { LYRICS_CLASS } from "@constants";

/**
 * The style tokens a display is sent. A device has no CSS engine, and an old one cannot even parse
 * `color(display-p3 ...)` or `clamp()`, so every value leaves here resolved: colours as sRGB
 * `rgba()`, lengths in `px`, times in `ms`, plain numbers otherwise. A token that will not resolve
 * is left out rather than sent raw.
 */
const COLOR_TOKENS = [
  "--blyrics-ui-text-color",
  "--blyrics-lyric-active-color",
  "--blyrics-lyric-inactive-color",
  "--blyrics-translated-color",
  "--blyrics-glow-color",
];
const WEIGHT_TOKENS = ["--blyrics-font-weight", "--blyrics-translated-font-weight"];
const NUMBER_TOKENS = [
  "--blyrics-scale",
  "--blyrics-active-scale",
  "--blyrics-animate-word-wobble",
  "--blyrics-animate-highlight-glow",
];
const LENGTH_TOKENS = ["--blyrics-highlight-glow-radius-from"];
const TIME_TOKENS = ["--blyrics-timing-offset", "--blyrics-richsync-timing-offset", "--blyrics-scroll-timing-offset"];

/** A colour no theme uses, to tell a canvas that refused a value from one that painted it. */
const UNPAINTED = "#010203";

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/** `rgb(1, 2, 3)` and `rgba(1, 2, 3, 0.5)`, which is how a browser writes a computed sRGB colour. */
function legacyRgba(color: string): string | null {
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
  return match ? `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${round(Number(match[4] ?? 1), 3)})` : null;
}

/**
 * Takes the alpha off a colour in the modern `fn(... / alpha)` form. Painting the opaque colour and
 * putting the alpha back keeps both exact, where reading a translucent pixel would round them.
 */
function splitAlpha(color: string): { opaque: string; alpha: number } {
  const match = /^(.*?)\s*\/\s*([\d.]+)(%?)\s*\)$/.exec(color);
  if (!match) return { opaque: color, alpha: 1 };
  const alpha = Number(match[2]) / (match[3] ? 100 : 1);
  return { opaque: `${match[1]})`, alpha: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1 };
}

/** A computed CSS time, which a browser writes in seconds, as whole milliseconds. */
function toMilliseconds(time: string): string | null {
  const match = /^(-?[\d.]+)(ms|s)$/.exec(time);
  if (!match) return null;
  const value = Number(match[1]) * (match[2] === "s" ? 1000 : 1);
  return Number.isFinite(value) ? `${Math.round(value)}ms` : null;
}

let canvas: OffscreenCanvasRenderingContext2D | null | undefined;

function paintedRgb(color: string): string | null {
  canvas ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  if (!canvas) return null;
  canvas.fillStyle = UNPAINTED;
  canvas.fillStyle = color;
  if (canvas.fillStyle === UNPAINTED) return null;
  canvas.fillRect(0, 0, 1, 1);
  const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
  return `${red}, ${green}, ${blue}`;
}

function toRgba(color: string): string | null {
  const legacy = legacyRgba(color);
  if (legacy) return legacy;
  const { opaque, alpha } = splitAlpha(color);
  const rgb = paintedRgb(opaque);
  return rgb && `rgba(${rgb}, ${round(alpha, 3)})`;
}

/** What `property` computes to when given `value`, or null when the property does not take it. */
function computed(element: HTMLElement, property: string, value: string): string | null {
  element.style.removeProperty(property);
  if (value === "") return null;
  element.style.setProperty(property, value);
  if (element.style.getPropertyValue(property) === "") return null;
  return getComputedStyle(element).getPropertyValue(property).trim() || null;
}

/**
 * Reads the tokens where the lyrics are styled, so what a theme overrides on the lyrics container
 * counts, and resolves them on a hidden probe that stands in for a line and what it holds: relative
 * units then mean what they mean for the lyrics.
 */
export function resolveThemeTokens(doc: Document): Record<string, string> {
  const source = doc.getElementsByClassName(LYRICS_CLASS)[0] ?? doc.documentElement;
  const declared = getComputedStyle(source);
  const raw = (token: string): string => declared.getPropertyValue(token).trim();

  const outer = doc.createElement("div");
  const line = doc.createElement("div");
  const leaf = doc.createElement("div");
  outer.style.display = "none";
  outer.style.fontSize = getComputedStyle(source.parentElement ?? source).fontSize;
  line.append(leaf);
  outer.append(line);
  doc.documentElement.append(outer);

  const vars: Record<string, string> = {};
  const put = (token: string, value: string | null): void => {
    if (value) vars[token] = value;
  };
  try {
    for (const token of COLOR_TOKENS) put(token, toRgba(computed(leaf, "color", raw(token)) ?? ""));

    const family = raw("--blyrics-font-family") || raw("--blyrics-default-font-family");
    put("--blyrics-font-family", computed(leaf, "font-family", family));
    for (const token of WEIGHT_TOKENS) put(token, computed(leaf, "font-weight", raw(token)));

    const size = computed(line, "font-size", raw("--blyrics-font-size"));
    const sizePx = size?.endsWith("px") ? Number.parseFloat(size) : Number.NaN;
    if (sizePx > 0) put("--blyrics-font-size", `${round(sizePx, 2)}px`);
    const translated = computed(leaf, "font-size", raw("--blyrics-translated-font-size"));
    if (translated?.endsWith("px")) {
      put("--blyrics-translated-font-size", `${round(Number.parseFloat(translated), 2)}px`);
    }

    const lineHeight = computed(line, "line-height", raw("--blyrics-line-height")) ?? "";
    const ratio = lineHeight.endsWith("px") ? Number.parseFloat(lineHeight) / sizePx : Number(lineHeight);
    if (ratio > 0 && Number.isFinite(ratio)) put("--blyrics-line-height", String(round(ratio, 3)));

    for (const token of NUMBER_TOKENS) {
      const value = Number(computed(leaf, "scale", raw(token)) ?? Number.NaN);
      if (Number.isFinite(value)) put(token, String(round(value, 4)));
    }
    // On the leaf, so that a length in `em` is measured against a lyric word's own size.
    for (const token of LENGTH_TOKENS) {
      const length = computed(leaf, "margin-left", raw(token));
      if (length?.endsWith("px")) put(token, `${round(Number.parseFloat(length), 2)}px`);
    }
    for (const token of TIME_TOKENS) put(token, toMilliseconds(computed(leaf, "transition-delay", raw(token)) ?? ""));
  } finally {
    outer.remove();
  }
  return vars;
}
