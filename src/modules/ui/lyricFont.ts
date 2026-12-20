export const isThemeFont = (id: string) =>
  /^https:\/\/fonts\.gstatic\.com\/s\/[a-z0-9]+\/v[0-9]+\/[a-zA-Z0-9_.-]{1,256}\.woff2$/.test(id);

export async function requestLyricFont(id: string): Promise<string | null> {
  return chrome.runtime.sendMessage({ action: "lyricFont", id });
}

export function decodeBase64(data: string | null) {
  if (!data) throw new Error("Lyric font unavailable");
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function readLyricFont(id: string) {
  return decodeBase64(await requestLyricFont(id));
}
