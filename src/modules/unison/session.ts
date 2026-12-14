import { UNISON_API_BASE_URL } from "@constants";
import { getStoredKeyId, lyricsToken } from "@core/keyIdentity";
import { warnUnison } from "@core/logger";

const LYRICS_SESSION_WAIT_MS = 250;

export async function getUnisonSession(refused?: string): Promise<string | null> {
  // Let the background finish rotating the single-use refresh token even if this play goes public.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), LYRICS_SESSION_WAIT_MS);
    });
    return await Promise.race([lyricsToken(refused), deadline]);
  } catch (error) {
    warnUnison("Lyrics session unavailable", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAsListener(url: string, init: RequestInit = {}): Promise<Response> {
  const target = new URL(url);
  if (target.origin !== new URL(UNISON_API_BASE_URL).origin || (init.method ?? "GET").toUpperCase() !== "GET")
    throw new Error("Unexpected lyrics session destination");
  const read = async (token: string | null) => {
    const headers = new Headers(init.headers);
    headers.delete("Authorization");
    headers.delete("x-key-id");
    if (token) headers.set("Authorization", "Bearer " + token);
    else {
      const keyId = await getStoredKeyId().catch(() => null);
      if (keyId) headers.set("x-key-id", keyId);
    }
    return fetch(url, { ...init, headers, redirect: "error" });
  };
  const token = await getUnisonSession();
  const response = await read(token);
  if (!token || response.status !== 401) return response;
  const next = await getUnisonSession(token);
  if (!next || next === token) return read(null);
  const retry = await read(next);
  return retry.status === 401 ? read(null) : retry;
}
