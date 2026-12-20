const sharedOrigins = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdnjs.cloudflare.com",
  "https://use.typekit.net",
  "https://fonts.bunny.net",
  "https://fonts.boidu.dev",
];

export const themeFonts = {
  fontOrigins: [
    "https://fonts.gstatic.com",
    "https://cdn.fontshare.com",
    "https://encore.scdn.co",
    "https://r2.fonts.boidu.dev",
    ...sharedOrigins,
  ],
  stylesheetOrigins: ["https://fonts.googleapis.com", "https://api.fontshare.com", ...sharedOrigins],
};

export function isThemeFont(id: string) {
  if (!id.startsWith("https://") || id.length > 2048 || !URL.canParse(id)) return false;
  const url = new URL(id);
  return (
    !url.username && !url.password && themeFonts.fontOrigins.includes(url.origin) && /\.woff2$/i.test(url.pathname)
  );
}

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
