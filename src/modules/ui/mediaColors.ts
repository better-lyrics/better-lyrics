import { PALETTE_SIZE_PX, PALETTE_SCORING as scoring } from "@constants";
import { logCore } from "@core/logger";

interface Swatch {
  r: number;
  g: number;
  b: number;
  count: number;
}

function hex({ r, g, b }: Swatch): string {
  return "#" + [r, g, b].map(channel => Math.round(channel).toString(16).padStart(2, "0")).join("");
}

type Lab = [number, number, number];

function linear(channel: number) {
  const x = channel / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

function toLab(color: Swatch): Lab {
  const r = linear(color.r);
  const g = linear(color.g);
  const b = linear(color.b);
  const l = Math.cbrt(0.41222147 * r + 0.53633254 * g + 0.05144599 * b);
  const m = Math.cbrt(0.2119035 * r + 0.68069955 * g + 0.10739696 * b);
  const s = Math.cbrt(0.08830246 * r + 0.28171884 * g + 0.6299787 * b);
  return [
    0.21045426 * l + 0.79361779 * m - 0.00407205 * s,
    1.9779985 * l - 2.42859221 * m + 0.45059371 * s,
    0.02590404 * l + 0.78277177 * m - 0.80867577 * s,
  ];
}

function distance(x: Lab, y: Lab) {
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

function smooth(low: number, high: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// Keep the cover picker aligned with Braccato's background.wgsl. Count nearby
// hues together for support, but return a real swatch from the artwork.
function selectColors(buckets: Map<number, Swatch>, total: number) {
  const mean: Lab = [0, 0, 0];
  const { hues, neutrals } = scoring;
  const sectors = new Uint32Array(hues + neutrals);
  const colors = Array.from(buckets, ([id, color]) => {
    color.r /= color.count;
    color.g /= color.count;
    color.b /= color.count;
    const lab = toLab(color);
    const [l, a, b] = lab;
    const chroma = Math.hypot(a, b);
    const sector =
      chroma < scoring.neutralChroma
        ? hues + Math.min(neutrals - 1, Math.floor(l * neutrals))
        : Math.round(hues + (Math.atan2(b, a) * hues) / (2 * Math.PI)) % hues;
    sectors[sector] += color.count;
    for (let i = 0; i < 3; i++) mean[i] += (lab[i] * color.count) / total;
    return { ...color, id, lab, chroma, sector, score: 0 };
  });
  for (const color of colors) {
    const { sector, lab, count, chroma } = color;
    let support = sectors[sector];
    if (sector < hues) support += (sectors[(sector + hues - 1) % hues] + sectors[(sector + 1) % hues]) / 2;
    const area = (count + scoring.neighborhood * (support - count)) / total;
    const light = smooth(scoring.dark, scoring.mid, lab[0]) * (1 - smooth(scoring.bright, 1, lab[0]));
    color.score =
      smooth(scoring.minArea, scoring.reliableArea, area) *
      (scoring.chromaWeight * Math.min(1, chroma / scoring.vividChroma) +
        scoring.lightnessWeight * light +
        scoring.areaWeight * Math.sqrt(Math.min(1, area / scoring.areaCap)) +
        scoring.contrastWeight * Math.min(1, distance(lab, mean) / scoring.contrastDistance));
  }
  const best = (score: (color: (typeof colors)[number]) => number) => {
    let winner;
    let high = 0;
    for (const color of colors) {
      const value = score(color);
      if (value > high || (value === high && winner && color.id > winner.id)) {
        winner = color;
        high = value;
      }
    }
    return winner;
  };
  const dominant = best(color => color.count) ?? colors[0];
  const primary = best(color => color.score) ?? dominant;
  const secondary = best(color => color.score * distance(color.lab, primary.lab)) ?? primary;
  return { primary, secondary, dominant };
}

function palette(pixels: Uint8ClampedArray) {
  const buckets = new Map<number, Swatch>();
  const brightness: number[] = [];
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    let swatch = buckets.get(key);
    if (!swatch) {
      swatch = { r: 0, g: 0, b: 0, count: 0 };
      buckets.set(key, swatch);
    }
    swatch.r += r;
    swatch.g += g;
    swatch.b += b;
    swatch.count++;
    brightness.push((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255);
  }
  if (!buckets.size) return;
  const { primary, secondary, dominant } = selectColors(buckets, brightness.length);
  brightness.sort((a, b) => a - b);
  return {
    "--blyrics-album-primary": hex(primary),
    "--blyrics-album-secondary": hex(secondary),
    "--blyrics-album-dominant": hex(dominant),
    "--blyrics-album-brightness": brightness[Math.floor(brightness.length * 0.9)].toFixed(3),
  };
}

type Palette = ReturnType<typeof palette>;

function publish(previous: Palette, next: Palette) {
  const style = document.documentElement.style;
  if (next) {
    for (const [key, value] of Object.entries(next)) {
      if (value !== previous?.[key as keyof typeof next]) style.setProperty(key, value);
    }
  } else if (previous) {
    for (const key of Object.keys(previous)) style.removeProperty(key);
  }
  return next;
}

function sampler() {
  return new OffscreenCanvas(PALETTE_SIZE_PX, PALETTE_SIZE_PX).getContext("2d", { willReadFrequently: true });
}

let artwork: string | undefined;
let image: HTMLImageElement | undefined;
let album: Palette;
let onAlbum: ((colors: Palette) => void) | undefined;

export function getThemeArtwork() {
  return artwork;
}

function sampleArtwork() {
  if (!artwork || !onAlbum || image || album) return;
  const candidate = new Image();
  image = candidate;
  candidate.crossOrigin = "anonymous";
  candidate.onload = () => {
    if (image !== candidate) return;
    image = undefined;
    try {
      const context = sampler();
      if (!context) return;
      context.drawImage(candidate, 0, 0, PALETTE_SIZE_PX, PALETTE_SIZE_PX);
      album = publish(album, palette(context.getImageData(0, 0, PALETTE_SIZE_PX, PALETTE_SIZE_PX).data));
    } catch (error) {
      logCore("Could not sample album art", error);
      return;
    }
    if (album) onAlbum?.(album);
  };
  candidate.onerror = () => {
    if (image === candidate) image = undefined;
  };
  candidate.src = artwork;
}

export function setThemeArtwork(url?: string) {
  if (url === artwork) return;
  artwork = url;
  image = undefined;
  if (album) {
    album = publish(album, undefined);
    onAlbum?.(undefined);
  }
  sampleArtwork();
}

// Page styles and cross-window messages can only consume a static cover.
export function configureAlbumColors(css: string, update?: (colors: Palette) => void) {
  if (/--blyrics-album-(primary|secondary|dominant|brightness)\b/.test(css)) {
    onAlbum = update;
    sampleArtwork();
  } else {
    onAlbum = undefined;
    image = undefined;
    album = publish(album, undefined);
  }
  return album;
}

export function disposeAlbumColors() {
  configureAlbumColors("");
  artwork = undefined;
}
