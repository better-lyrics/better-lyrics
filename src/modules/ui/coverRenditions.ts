/** One size of an animated cover. They are square, so `size` is its width and height in pixels. */
export type Rendition = { url: string; size: number };

/** Below this they are too heavily compressed to be looked at. */
const SMALLEST_SHOWN = 768;

/** Compression costs detail: it takes this many pixels per pixel on screen to look no softer than the largest one. */
const SPARE_PIXELS = 1.6;

/**
 * The files behind a cover's HLS playlist, smallest first, ending with `largest`, the one the lookup names. That one is
 * 2160 pixels of 10-bit HEVC in 40 to 60 MB, for a cover usually shown at 340 to 800 pixels. H.264 goes up to 1080.
 */
export function coverRenditions(
  playlist: string,
  base: string,
  largest: string,
  canPlay: (codecs: string) => boolean
): Rendition[] {
  const lines = playlist.split("\n").map(line => line.trim());
  const best = new Map<number, { url: string; bandwidth: number }>();
  let full = 0;
  lines.forEach((line, i) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:") || !URL.canParse(lines[i + 1] ?? "", base)) return;
    // Each stream's playlist sits next to the file it cuts into segments. Trust that only if it holds for `largest`.
    const url = new URL(lines[i + 1], base).href.replace(/\.m3u8$/, "-.mp4");
    const [, width, height] = /[:,]RESOLUTION=(\d+)x(\d+)/.exec(line) ?? [];
    if (!width || width !== height) return;
    const size = Number(width);
    const codecs = /[:,]CODECS="([^"]*)"/.exec(line)?.[1] ?? "";
    // A browser that can't play `largest` has never shown animated covers. The smaller ones are no reason to start.
    if (url.split("/").at(-1) === largest.split("/").at(-1) && canPlay(codecs)) full = size;
    const bandwidth = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0);
    if (!codecs.startsWith("avc1.") || /[:,]VIDEO-RANGE=(?!SDR)/.test(line)) return;
    if (bandwidth > (best.get(size)?.bandwidth ?? 0)) best.set(size, { url, bandwidth });
  });
  if (!full) return [];
  return [
    ...[...best]
      .filter(([size]) => size < full)
      .sort(([a], [b]) => a - b)
      .map(([size, { url }]) => ({ url, size })),
    { url: largest, size: full },
  ];
}

/**
 * The smallest rendition that looks no softer than the largest at this many pixels on screen. A cover that isn't shown still
 * colors the background, which needs no more than the smallest there is.
 */
export function pickRendition(renditions: Rendition[], pixels: number): Rendition | undefined {
  const needed = pixels && Math.max(pixels * SPARE_PIXELS, SMALLEST_SHOWN);
  return renditions.find(({ size }) => size >= needed) ?? renditions.at(-1);
}
