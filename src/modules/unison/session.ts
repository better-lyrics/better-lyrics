import { UNISON_API_BASE_URL } from "@constants";
import { getIdentity, lyricsToken } from "@core/keyIdentity";
import { warnUnison } from "@core/logger";

export async function getUnisonSession(refused?: string): Promise<string | null> {
  try {
    return await lyricsToken(refused);
  } catch (error) {
    warnUnison("Lyrics session unavailable", error);
    return null;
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
      const identity = await getIdentity().catch(() => null);
      if (identity) headers.set("x-key-id", identity.keyId);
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
