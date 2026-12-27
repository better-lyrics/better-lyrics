import { ANIMATED_ART_ORIGIN, ANIMATED_ART_TTL_MS } from "@constants";

const prefix = "blyrics_animated-art:";
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function downloadArtworkCache(entries: Record<string, unknown>) {
  const link = document.createElement("a");
  link.download = "better-lyrics-artwork-cache.json";
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ version: "1.0", entries }, null, 2)], { type: "application/json" })
  );
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export async function artworkEntries() {
  const storage = chrome.storage.local;
  const names = storage.getKeys ? await storage.getKeys() : Object.keys(await storage.get(null));
  const keys = names.filter(key => key.startsWith(prefix));
  return chrome.storage.local.get(keys);
}

function validUrl(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && url.origin === ANIMATED_ART_ORIGIN && !url.username && !url.password;
}

export function readArtworkCache(data: unknown) {
  if (!record(data) || !record(data.entries)) throw Error("Invalid artwork cache");
  const items: Record<string, unknown> = {};
  const now = Date.now();
  for (const [key, item] of Object.entries(data.entries)) {
    let name = key;
    let value: unknown;
    let expiry = now + ANIMATED_ART_TTL_MS;
    if (key.startsWith("bls_")) {
      const [artist, album] = key.slice(4).split("|");
      if (!artist || !album) continue;
      name = prefix + JSON.stringify([artist, album, ""]);
      if (validUrl(item)) value = [{ url: item, size: 0 }];
      else if (record(item) && typeof item.notFoundAt === "number") {
        value = false;
        expiry = Math.min(expiry, item.notFoundAt + ANIMATED_ART_TTL_MS);
      } else continue;
    } else if (key.startsWith(prefix) && record(item) && typeof item.expiry === "number") {
      const parts = JSON.parse(key.slice(prefix.length));
      if (!Array.isArray(parts) || parts.length !== 3 || parts.some(part => typeof part !== "string")) continue;
      expiry = Math.min(expiry, item.expiry);
      value = item.value;
      if (
        value !== false &&
        !(
          Array.isArray(value) &&
          value.length &&
          value.every(
            entry => record(entry) && validUrl(entry.url) && Number.isSafeInteger(entry.size) && Number(entry.size) >= 0
          )
        )
      )
        continue;
    } else continue;
    if (expiry > now) items[name] = { type: "transient", value, expiry };
  }
  if (!Object.keys(items).length) throw Error("No valid artwork entries");
  return items;
}
