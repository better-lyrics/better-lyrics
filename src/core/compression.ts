import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import { warnCore } from "@core/logger";

const COMPRESSED_PREFIX = "__COMPRESSED__";

function encodePayload(bytes: Uint8Array): string {
  const base64 = bytes.toBase64?.() ?? btoa(strFromU8(bytes, true));
  return COMPRESSED_PREFIX + base64;
}

export async function compressPayload(data: string, utf8: Uint8Array<ArrayBuffer>): Promise<string> {
  if (typeof CompressionStream === "function") {
    try {
      const stream = new Response(utf8).body!.pipeThrough(new CompressionStream("gzip"));
      return encodePayload(new Uint8Array(await new Response(stream).arrayBuffer()));
    } catch (error) {
      warnCore("Native gzip compression failed, falling back to fflate:", error);
    }
  }
  return compressString(data, utf8);
}

export function compressString(data: string, utf8?: Uint8Array): string {
  try {
    // An identical save must not look like a new theme because a second elapsed.
    return encodePayload(gzipSync(utf8 ?? strToU8(data), { mtime: 0 }));
  } catch (error) {
    warnCore("Failed to compress:", error);
    return data;
  }
}

function compressedBytes(data: string) {
  const base64 = data.slice(COMPRESSED_PREFIX.length);
  return Uint8Array.fromBase64?.(base64) ?? strToU8(atob(base64), true);
}

// Streaming pays off for large lyrics and themes. Tiny records and miss markers
// are cheaper to inflate directly, and cache summaries need a synchronous result.
export function decompressPayload(data: string): string | Promise<string> {
  return data.length >= 8192 && isCompressed(data) && typeof DecompressionStream === "function"
    ? decompressStream(data)
    : decompressString(data);
}

async function decompressStream(data: string): Promise<string> {
  try {
    const gzip = new Response(compressedBytes(data));
    const stream = gzip.body!.pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  } catch (error) {
    warnCore("Native gzip decompression failed, falling back to fflate:", error);
    return decompressString(data);
  }
}

export function decompressString(data: string): string {
  if (!data.startsWith(COMPRESSED_PREFIX)) {
    return data;
  }

  try {
    return strFromU8(gunzipSync(compressedBytes(data)));
  } catch (err) {
    warnCore("Failed to decompress:", err);
    return data;
  }
}

export function isCompressed(data: string): boolean {
  return data.startsWith(COMPRESSED_PREFIX);
}
