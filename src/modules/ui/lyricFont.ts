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
