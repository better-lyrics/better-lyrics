import type { ArtworkImage, ArtworkWant } from "@modules/serialDisplay/protocol";

const FETCH_TIMEOUT_MS = 15000;
const ENCODE_QUALITY = 0.85;
/** A cover is tens of kilobytes at any size a device asks for. This only stops a runaway encode. */
const MAX_ENCODED_BYTES = 4 * 1024 * 1024;

/**
 * Where to look for a track's cover, best first: the queue's own art at the size the device wants,
 * then the video's frames, which are 16:9 and so only stand in when the queue had none.
 */
export function artworkCandidates(videoId: string, thumbnailUrl: string | undefined, size: number): string[] {
  const frames = [
    `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  ];
  if (!thumbnailUrl) return frames;
  const sized = /w\d+-h\d+/.test(thumbnailUrl)
    ? thumbnailUrl.replace(/w\d+-h\d+/, `w${size}-h${size}`)
    : thumbnailUrl.replace(/\/(sd|hq|mq)?default\.jpg/, "/maxresdefault.jpg");
  return [sized, ...frames.filter(url => url !== sized)];
}

/** The size that fits `width` by `height` inside a square of `size`, keeping its shape and never growing it. */
function fitWithin(width: number, height: number, size: number): { width: number; height: number } {
  const scale = Math.min(1, size / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Fetches a cover, scales it down to what the device asked for and encodes it in the format it asked for. */
async function loadArtwork(url: string, want: ArtworkWant, signal: AbortSignal): Promise<ArtworkImage> {
  const response = await fetch(url, {
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, want.size);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: want.mime, quality: ENCODE_QUALITY });
    // A browser that cannot write the format silently writes PNG instead.
    if (blob.type !== want.mime) throw new Error(`Cannot encode ${want.mime}`);
    if (blob.size > MAX_ENCODED_BYTES) throw new Error(`Encoded image is ${blob.size} bytes`);
    return { mime: want.mime, width, height, bytes: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    bitmap.close();
  }
}

/** The first candidate that loads, or null when none does. Rejects only when `signal` aborts. */
export async function loadFirstArtwork(
  urls: readonly string[],
  want: ArtworkWant,
  signal: AbortSignal,
  onFailure: (url: string, error: unknown) => void
): Promise<ArtworkImage | null> {
  for (const url of urls) {
    try {
      return await loadArtwork(url, want, signal);
    } catch (error) {
      signal.throwIfAborted();
      onFailure(url, error);
    }
  }
  return null;
}
