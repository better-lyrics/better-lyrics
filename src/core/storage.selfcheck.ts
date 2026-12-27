import assert from "node:assert/strict";

const local: Record<string, unknown> = {};
const failures = { localRemove: false, full: false };
let fullReads = 0;
Object.assign(globalThis, {
  chrome: {
    runtime: { getManifest: () => ({ version: "1.0.0" }) },
    storage: {
      local: {
        get: async (key: string | string[] | null) => {
          if (Array.isArray(key)) return Object.fromEntries(key.map(k => [k, local[k]]));
          if (key !== null) return { [key]: local[key] };
          fullReads++;
          return { ...local };
        },
        set: async (items: Record<string, unknown>) => {
          if (failures.full && local.blyrics_stale) throw new Error("QUOTA_BYTES quota exceeded");
          Object.assign(local, items);
        },
        getBytesInUse: async (keys?: string[] | null) =>
          (keys ?? Object.keys(local)).reduce(
            (sum, key) => (key in local ? sum + key.length + JSON.stringify(local[key]).length : sum),
            0
          ),
        remove: async (keys: string | string[]) => {
          if (failures.localRemove) throw new Error("local remove failed");
          for (const key of Array.isArray(keys) ? keys : [keys]) delete local[key];
        },
      },
    },
  },
});

const {
  clearAllOffsets,
  clearLyricCache,
  getStorageBreakdown,
  getTransientStorage,
  setPersistentEntries,
  setPersistentStorage,
  setTransientStorage,
  storageCategoryForKey,
  StorageStats,
  clearSongCache,
  purgeExpiredKeys,
} = await import("@core/storage");
const { loadProviderPin, saveProviderPin } = await import("@modules/lyrics/providerPin");
const { compressString } = await import("@core/compression");

const entry = { type: "transient", value: "x", expiry: 0 };
const seed = (items: Record<string, unknown>): void => {
  for (const key of Object.keys(local)) delete local[key];
  Object.assign(local, items);
};

async function summarizeLyricCache(items: Record<string, unknown>) {
  seed(items);
  return (await getStorageBreakdown()).lyrics;
}

// -- Happy paths --------------------------
{
  seed({
    "blyrics_abcdefghijk_bLyrics-richsynced": entry,
    "blyrics_abcdefghijk_lrclib-synced": entry,
    "blyrics_zyxwvutsrqp_yt-lyrics": entry,
    blyrics_zyxwvutsrqp_unison: entry,
    blyrics_featured_themes: { themes: [] },
    blyrics_stableReleaseCheck: { checkedAt: 1 },
    userIdentity: { keyId: "k" },
  });
  const info = await getStorageBreakdown();
  assert.equal(info.lyrics.songs, 2, "counts unique songs across lyric cache keys");
  assert.equal(
    info.bytes.lyrics,
    Object.keys(local)
      .slice(0, 4)
      .reduce((size, key) => size + key.length + JSON.stringify(entry).length, 0),
    "size covers only lyric cache keys"
  );

  assert.equal(await clearLyricCache(), 4, "counts entries removed rather than unique songs");
  assert.deepEqual(
    Object.keys(local).sort(),
    ["blyrics_featured_themes", "blyrics_stableReleaseCheck", "userIdentity"],
    "clearing lyrics keeps featured themes, the release check and identity"
  );
  assert.equal((await getStorageBreakdown()).bytes.lyrics, 0, "the live stat reflects a clear");
}

// -- Edge cases --------------------------
{
  seed({ blyrics_featured_themes: { themes: [] }, blyrics_stableReleaseCheck: { checkedAt: 1 } });
  assert.equal(await clearLyricCache(), 0, "non-lyric caches leave nothing to clear");

  seed({ blyrics_abcdefghijk_metadata: entry });
  assert.equal(await clearLyricCache(), 1, "metadata alone is still clearable");
  assert.deepEqual(Object.keys(local), [], "cached song metadata is cleared with the lyrics");

  seed({ "blyrics__yt-lyrics": entry, "blyrics_yt-lyrics": entry });
  assert.equal(await clearLyricCache(), 0, "keys without a video id are not lyric caches");

  seed({ "other_abcdefghijk_yt-lyrics": entry });
  assert.equal(await clearLyricCache(), 0, "keys without the cache prefix are ignored");
}

// -- Invariants --------------------------
{
  const key = "blyrics_abcdefghijk_yt-lyrics";
  seed({ blyrics_featured_themes: {} });
  const before = fullReads;
  const miss = JSON.stringify({ version: "2.2.0", missing: true });
  await setTransientStorage(key, miss, 60_000);
  assert.equal(await getTransientStorage(key), miss);
  assert.equal(fullReads, before, "saving a provider result must not read the entire cache");
  assert.equal((await getStorageBreakdown()).lyrics.songs, 0, "a stored miss is excluded from the song count");

  const storage = chrome.storage.local;
  storage.getKeys = async () => Object.keys(local);
  const beforeClear = fullReads;
  assert.equal(await clearLyricCache(), 1);
  assert.equal(await clearLyricCache(), 0);
  assert.equal(fullReads, beforeClear, "clearing needs no payloads when the browser can enumerate keys");
  assert.deepEqual(Object.keys(local), ["blyrics_featured_themes"], "clearing twice is idempotent");
}

// -- Error paths --------------------------
{
  seed({ "blyrics_abcdefghijk_yt-lyrics": entry });
  failures.localRemove = true;
  await assert.rejects(clearLyricCache(), /local remove failed/, "a failed removal rejects");
  failures.localRemove = false;
}

{
  seed({ blyrics_stale: { ...entry, expiry: Date.now() - 1 }, blyrics_current: entry });
  failures.full = true;
  const before = fullReads;
  const a = "blyricsOffset_song_lrclib-synced";
  const b = "blyricsOffset_song_bLyrics-synced";
  await Promise.all([
    setPersistentEntries([
      [a, 1.8],
      [b, 0],
    ]),
    setPersistentStorage("pin", { key: "yt-lyrics" }),
    saveProviderPin("song", { key: "lrclib-synced", unisonLyricsId: null }),
    saveProviderPin("song", null),
  ]);
  failures.full = false;
  assert.equal(fullReads, before + 1, "writes at quota share one purge before retrying");
  assert.equal(await loadProviderPin("song"), null, "a quota retry never restores a pin removed during the purge");
  assert.deepEqual(await Promise.all([a, b].map(getTransientStorage)), [1.8, 0], "both source edits survive the retry");
  assert.equal(await clearAllOffsets(), 2);
  assert.deepEqual(await getTransientStorage("pin"), { key: "yt-lyrics" });
  assert.equal(local.blyrics_current, entry);
}

// -- Storage categories --------------------------
{
  assert.equal(storageCategoryForKey("blyrics_abcdefghijk_bLyrics-richsynced"), "lyrics");
  assert.equal(storageCategoryForKey("blyrics_abcdefghijk_metadata"), "lyrics", "metadata belongs to the lyric cache");
  assert.equal(
    storageCategoryForKey("blyrics_abcdefghijk_unison"),
    "lyrics",
    "Unison's per-song entry belongs to the lyric cache"
  );
  assert.equal(storageCategoryForKey("storeTheme:abc"), "themes");
  assert.equal(storageCategoryForKey("storeThemeIndex"), "themes");
  assert.equal(storageCategoryForKey("customThemes"), "themes");
  assert.equal(storageCategoryForKey("customCSS"), "themes");
  assert.equal(storageCategoryForKey("customCSS_chunk_3"), "themes");
  assert.equal(storageCategoryForKey("customCSS_chunked"), "themes", "regression: chunk bookkeeping is theme storage");
  assert.equal(storageCategoryForKey("customCSS_chunkCount"), "themes");
  assert.equal(storageCategoryForKey("cssCompressed"), "themes");
  assert.equal(storageCategoryForKey("userThemeRatings"), "themes");
  assert.equal(storageCategoryForKey("userThemeInstalls"), "themes");
  assert.equal(storageCategoryForKey("blyrics_featured_themes"), "themes");
  assert.equal(storageCategoryForKey("blyricsOffset_abc_bLyrics-synced"), "offsets");
  assert.equal(storageCategoryForKey("jwtToken"), "other");
  assert.equal(storageCategoryForKey("userIdentity"), "other");
  assert.equal(storageCategoryForKey("blyrics_stableReleaseCheck"), "other", "a blyrics_ prefix alone is not lyrics");
  assert.equal(storageCategoryForKey(""), "other");
}

// -- Lyric cache summary --------------------------
{
  const lyric = (body: object) => ({ type: "transient", value: compressString(JSON.stringify(body)), expiry: 0 });
  const missing = lyric({ version: 1, missing: true });
  const found = lyric({ version: 1, lyrics: [{ words: "hi", startTimeMs: 0, durationMs: 1 }] });
  const summary = await summarizeLyricCache({
    "blyrics_aaaaaaaaaaa_bLyrics-richsynced": missing,
    "blyrics_aaaaaaaaaaa_lrclib-synced": found,
    blyrics_aaaaaaaaaaa_metadata: found,
    "blyrics_bbbbbbbbbbb_portato-richsynced": found,
    "blyrics_bbbbbbbbbbb_yt-lyrics": found,
    "blyrics_ccccccccccc_bLyrics-richsynced": missing,
    "blyrics_ddddddddddd_yt-lyrics": found,
    blyrics_eeeeeeeeeee_metadata: found,
    blyrics_featured_themes: { themes: [] },
  });
  assert.equal(summary.songs, 3, "counts songs with at least one real lyric entry");
  assert.deepEqual(
    summary.bySyncType,
    { syllable: 0, word: 1, line: 1, unsynced: 1 },
    "each song counts once, at its best sync type"
  );
}

// -- Lyric cache summary: edge cases --------------------------
{
  const body = JSON.stringify({ version: 1, lyrics: [] });
  assert.equal(
    (
      await summarizeLyricCache({
        "blyrics_aaaaaaaaaaa_lrclib-synced": { type: "transient", value: body, expiry: Date.now() - 1 },
      })
    ).songs,
    0,
    "regression: expired entries waiting for the purge are not cached lyrics"
  );
  assert.equal(
    (
      await summarizeLyricCache({
        "blyrics_aaaaaaaaaaa_lrclib-synced": { type: "transient", value: body, expiry: Date.now() + 60_000 },
      })
    ).songs,
    1,
    "unexpired entries count"
  );
  assert.deepEqual(await summarizeLyricCache({}), {
    songs: 0,
    bySyncType: { syllable: 0, word: 0, line: 0, unsynced: 0 },
  });
  const legacy = { type: "transient", value: "not json", expiry: 0 };
  assert.equal(
    (await summarizeLyricCache({ "blyrics_aaaaaaaaaaa_lrclib-synced": legacy })).songs,
    1,
    "unreadable entries still count as lyrics"
  );
  const missingPlain = { type: "transient", value: JSON.stringify({ missing: true }), expiry: 0 };
  assert.equal(
    (await summarizeLyricCache({ "blyrics_aaaaaaaaaaa_lrclib-synced": missingPlain })).songs,
    0,
    "uncompressed misses are misses too"
  );
}

// -- Lyric cache summary: Unison --------------------------
{
  const unison = (lookup: object) => ({
    type: "transient",
    value: compressString(JSON.stringify({ version: 1, lookup, validatedAt: null })),
    expiry: 0,
  });
  const found = (syncType: string, format: string) =>
    unison({ found: true, data: { syncType, format, lyrics: "<tt></tt>" } });
  const lrc = { type: "transient", value: compressString(JSON.stringify({ version: 1, lyrics: [] })), expiry: 0 };
  const summary = await summarizeLyricCache({
    blyrics_aaaaaaaaaaa_unison: found("richsync", "ttml"),
    "blyrics_aaaaaaaaaaa_portato-richsynced": lrc,
    "blyrics_aaaaaaaaaaa_lrclib-synced": lrc,
    blyrics_bbbbbbbbbbb_unison: found("richsync", "lrc"),
    blyrics_ccccccccccc_unison: unison({ found: false }),
  });
  assert.equal(summary.songs, 2, "a Unison-only song counts, a Unison miss does not");
  assert.deepEqual(
    summary.bySyncType,
    { syllable: 1, word: 1, line: 0, unsynced: 0 },
    "regression: a song's Unison TTML outranks its word and line entries"
  );
}

// -- Storage breakdown --------------------------
{
  seed({
    "blyrics_aaaaaaaaaaa_lrclib-synced": entry,
    "storeTheme:abc": { css: "a{}" },
    "blyricsOffset_aaaaaaaaaaa_lrclib-synced": entry,
    jwtToken: "t",
  });
  const breakdown = await getStorageBreakdown();
  const bytes = (key: string) => key.length + JSON.stringify(local[key]).length;
  assert.equal(breakdown.lyrics.songs, 1);
  assert.deepEqual(breakdown.bytes, {
    lyrics: bytes("blyrics_aaaaaaaaaaa_lrclib-synced"),
    themes: bytes("storeTheme:abc"),
    offsets: bytes("blyricsOffset_aaaaaaaaaaa_lrclib-synced"),
    other: bytes("jwtToken"),
  });
  assert.equal(
    breakdown.totalBytes,
    Object.values(breakdown.bytes).reduce((a, b) => a + b, 0),
    "total is the sum of the categories"
  );

  const storageLocal = (globalThis as unknown as { chrome: { storage: { local: Record<string, unknown> } } }).chrome
    .storage.local;
  const getBytesInUse = storageLocal.getBytesInUse;
  delete storageLocal.getBytesInUse;
  const estimated = await getStorageBreakdown();
  storageLocal.getBytesInUse = getBytesInUse;
  assert.deepEqual(estimated.bytes, breakdown.bytes, "without getBytesInUse (Firefox before 144) bytes are estimated");
}
{
  seed({});
  const empty = await getStorageBreakdown();
  assert.equal(empty.totalBytes, 0);
  assert.equal(empty.lyrics.songs, 0);
}

// A song can expire or be removed while the popup is counting the initial snapshot.
{
  const key = "blyrics_aaaaaaaaaaa_lrclib-synced";
  seed({ [key]: entry });
  const stats = new StorageStats();
  const pending = getStorageBreakdown(stats);
  delete local[key];
  stats.update({ [key]: { oldValue: entry } });
  await pending;
  assert.equal((await getStorageBreakdown(stats)).lyrics.songs, 0, "a stale read cannot restore a removed song");
}
// An incremental refresh keeps provider priority, expiry and Unison format.
{
  const key = "blyrics_aaaaaaaaaaa_unison";
  const other = "blyrics_aaaaaaaaaaa_yt-lyrics";
  seed({ [other]: entry });
  const stats = new StorageStats();
  await getStorageBreakdown(stats);
  const before = fullReads;
  for (const expiry of [Date.now() + 10_000, Date.now() - 5, 0]) {
    const lookup = { found: true, data: { syncType: "richsync", format: "ttml", lyrics: "<tt></tt>" } };
    const newValue = { ...entry, expiry, value: compressString(JSON.stringify({ lookup })) };
    local[key] = newValue;
    stats.update({ [key]: { newValue } });
    const info = await getStorageBreakdown(stats);
    assert.equal(info.lyrics.songs, 1);
    assert.equal(info.lyrics.bySyncType.syllable, expiry && expiry < Date.now() ? 0 : 1);
  }
  assert.equal(fullReads, before, "a changed provider does not reread the store");
  await clearSongCache("aaaaaaaaaaa");
  assert.deepEqual(local, {});
}

// -- Startup purge --------------------------
{
  seed({
    "blyrics_abcdefghijk_bLyrics-richsynced": entry,
    blyrics_abcdefghijk_unison: entry,
    "blyrics_abcdefghijk_discontinued-synced": entry,
    "blyrics_ab_defghijk_discontinued-richsync": entry,
    blyrics_featured_themes: { themes: [] },
    blyrics_stableReleaseCheck: { checkedAt: 1 },
  });
  await purgeExpiredKeys();
  assert.deepEqual(
    Object.keys(local).sort(),
    [
      "blyrics_abcdefghijk_bLyrics-richsynced",
      "blyrics_abcdefghijk_unison",
      "blyrics_featured_themes",
      "blyrics_stableReleaseCheck",
    ],
    "drops cached lyrics from providers that no longer exist, keeps everything else"
  );
}

{
  const key = "blyrics_aaaaaaaaaaa_yt-lyrics";
  seed({ [key]: { ...entry, expiry: Date.now() - 1 } });
  const cleanup = purgeExpiredKeys();
  local[key] = entry;
  await cleanup;
  assert.equal(local[key], entry, "do not delete a song refreshed during the initial scan");
}

console.log("storage self-check passed");
