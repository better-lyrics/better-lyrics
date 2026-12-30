import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import type { ProviderParameters } from "@modules/lyrics/providers/shared";

const requests: ReadableStreamDefaultController<Uint8Array>[] = [];
const writes: string[][] = [];
const reads: string[][] = [];
const delayed = new Map<string, Promise<void>>();
const local: Record<string, unknown> = {
  jwtToken: `test.${btoa(JSON.stringify({ exp: 4102444800 }))}.test`,
};

Object.assign(globalThis, {
  chrome: {
    runtime: { getManifest: () => ({ version: "1.0.0" }) },
    storage: {
      local: {
        get: async (key: string | string[]) => {
          const keys = Array.isArray(key) ? key : [key];
          reads.push(keys);
          const result = Object.fromEntries(keys.map(k => [k, local[k]]));
          for (const key of keys) if (delayed.has(key)) await delayed.get(key);
          return result;
        },
        set: async (values: Record<string, unknown>) => {
          writes.push(Object.keys(values));
          Object.assign(local, values);
        },
      },
    },
  },
  fetch: async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          requests.push(controller);
        },
      })
    ),
});

const { getLyrics, newSourceMap } = await import("@modules/lyrics/providers/shared");
const { awaitUnifiedStream, resetUnifiedStream } = await import("@modules/lyrics/providers/unified");
const make = (videoId: string): ProviderParameters => {
  local[`blyrics_${videoId}_unison`] = {
    value: JSON.stringify({ version: 1, validatedAt: Date.now(), lookup: { found: false } }),
    expiry: 0,
  };
  return {
    videoId,
    song: "Example",
    artist: "Example",
    duration: 40,
    album: null,
    audioTrackData: null,
    alwaysFetchMetadata: false,
    signal: new AbortController().signal,
    sourceMap: newSourceMap(),
  };
};
const send = (index: number, event: string, data: unknown) =>
  requests[index].enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));

// A prefetch and the live view can wait on the same provider, each with its own source map.
const preload = make("prefetch001");
const current = make(preload.videoId);
const first = getLyrics(preload, "metadata");
const joined = getLyrics(current, "metadata");
const skip = new AbortController();
const cancelled = getLyrics({ ...make(preload.videoId), signal: skip.signal }, "metadata");
await setImmediate();
skip.abort();
assert.equal(await Promise.race([cancelled, setImmediate("still waiting")]), null);
assert.equal(requests.length, 1);
send(0, "metadata", { song: "Corrected", duration: 40 });
await setImmediate();
assert.equal(current.sourceMap.metadata.filled, true);
assert.equal((await first)?.song, "Corrected");
assert.equal((await joined)?.song, "Corrected");

const pending = getLyrics(preload, "spicy-synced");
await setImmediate();
send(0, "done", {});
requests[0].close();
await awaitUnifiedStream(preload.videoId);
assert.equal(await pending, null);
assert.deepEqual(
  writes.map(keys => keys.length),
  [1, 10]
);
assert.ok(writes[1].every(key => !key.endsWith("_metadata") && !key.includes("unison")));

// A refresh must wake old callers and keep late events out of the replacement request.
const old = make("replaced001");
const before = getLyrics(old, "metadata");
await setImmediate();
const finished = awaitUnifiedStream(old.videoId);
resetUnifiedStream(old.videoId);
assert.equal(await before, null);
const next = make(old.videoId);
const after = getLyrics(next, "metadata");
await setImmediate();
assert.equal(requests.length, 3);
send(1, "metadata", { song: "Stale" });
await finished;
assert.equal(next.sourceMap.metadata.filled, false);
send(2, "metadata", { song: "New" });
await setImmediate();
assert.equal((await after)?.song, "New");
requests[2].error(new Error("synthetic network interruption"));
await awaitUnifiedStream(next.videoId);
assert.equal(next.sourceMap["spicy-synced"].filled, false);
assert.deepEqual(
  writes.map(keys => keys.length),
  [1, 10, 1]
);

// A prefetch owner can be cancelled without cancelling a player which joined its request.
const controller = new AbortController();
const prefetch = { ...make("cancelled01"), signal: controller.signal };
const player = make(prefetch.videoId);
const discarded = getLyrics(prefetch, "metadata");
const wanted = getLyrics(player, "metadata");
await setImmediate();
assert.equal(requests.length, 4);
controller.abort();
await setImmediate();
assert.equal(await discarded, null);
assert.equal(requests.length, 5);
send(3, "metadata", { song: "Discard" });
send(4, "metadata", { song: "Player" });
requests[4].close();
assert.equal((await wanted)?.song, "Player");
await awaitUnifiedStream(player.videoId);
assert.equal(prefetch.sourceMap.metadata.filled, false);

// Cached providers launch together but receive independent values and expiry checks.
const cached = make("cachedtest1");
const providers = ["spicy-synced", "legato-synced", "lrclib-synced", "bLyrics-synced"] as const;
for (const key of providers) {
  local[`blyrics_${cached.videoId}_${key}`] = { value: JSON.stringify({ version: "2.2.0", source: key }), expiry: 0 };
}
reads.length = 0;
const results = await Promise.all(providers.map(key => getLyrics(cached, key)));
assert.deepEqual(
  results.map(r => r?.source),
  providers
);
const requested = providers.map(key => `blyrics_${cached.videoId}_${key}`);
assert.deepEqual(reads, [requested.slice(0, 1), requested.slice(1)]);
assert.equal(requests.length, 5);

// An early stream end must not erase a hit that is still being decompressed.
const slow = make("slowlookup1");
const key = `blyrics_${slow.videoId}_lrclib-synced`;
const hit = { value: JSON.stringify({ version: "2.2.0", source: "cached" }), expiry: 0 };
local[key] = hit;
const metadata = getLyrics(slow, "metadata");
await setImmediate();
send(5, "metadata", { song: "Example" });
await metadata;
const release = Promise.withResolvers<void>();
delayed.set(key, release.promise);
const reading = getLyrics(slow, "lrclib-synced");
send(5, "done", {});
requests[5].close();
await awaitUnifiedStream(slow.videoId);
release.resolve();
assert.equal((await reading)?.source, "cached");
assert.equal(local[key], hit);

// A song refresh can reset a stream while its TTML reply is in the background worker.
const parsing = make("ttmlpending");
const worker = Promise.withResolvers<unknown>();
const xml = '<tt><body><div><p begin="1s" end="3s">Example</p></div></body></tt>';
Object.assign(chrome.runtime, { sendMessage: () => worker.promise });
const pendingTtml = getLyrics(parsing, "bLyrics-synced");
await setImmediate();
const parsingDone = awaitUnifiedStream(parsing.videoId);
send(6, "provider", { provider: "golyrics", results: { lyrics: xml } });
requests[6].close();
await setImmediate();
resetUnifiedStream(parsing.videoId);
worker.resolve(undefined);
await parsingDone;
assert.equal(await pendingTtml, null);
assert.equal(parsing.sourceMap["bLyrics-synced"].filled, false);

// The providers' "done" event can precede Unison's personal result. A shared
// miss must not finish the search, and skipping must release just that waiter.
const { beginUnisonStream, endUnisonStream, handleUnisonStreamEvent, waitForUnison } = await import(
  "@modules/lyrics/providers/unison"
);
const late = make("latepersonal");
const lateMetadata = getLyrics(late, "metadata");
await setImmediate();
send(7, "metadata", { song: "Example" });
await lateMetadata;
beginUnisonStream(late.videoId);
send(7, "provider", { provider: "unison", results: { stage: "shared", found: false } });
send(7, "done", {});
await setImmediate();
const skipped = new AbortController();
const stopped = waitForUnison(late.videoId, skipped.signal);
const personal = waitForUnison(late.videoId, late.signal);
skipped.abort();
await stopped;
assert.equal(await Promise.race([personal, setImmediate("waiting")]), "waiting");
send(7, "provider", { provider: "unison", results: { stage: "personal", found: false } });
assert.equal(await Promise.race([personal, setImmediate("waiting")]), undefined);
requests[7].close();
await awaitUnifiedStream(late.videoId);

// A saved pin reads Unison before a live selection exists to handle a refresh.
const pinned = make("pinnedparse");
const answer = {
  id: 1,
  videoId: pinned.videoId,
  song: pinned.song,
  artist: pinned.artist,
  lyrics: xml,
  format: "ttml",
  syncType: "linesync",
  effectiveScore: 0,
  voteCount: 0,
  userVote: null,
} as const;
delete local[`blyrics_${pinned.videoId}_unison`];
beginUnisonStream(pinned.videoId);
await handleUnisonStreamEvent(pinned.videoId, { stage: "shared", found: true, data: answer });
const delayedParse = Promise.withResolvers<unknown>();
const parsingPin = Promise.withResolvers<void>();
Object.assign(chrome.runtime, {
  getURL: (path: string) => path,
  sendMessage: () => {
    parsingPin.resolve();
    return delayedParse.promise;
  },
});
const pin = getLyrics(pinned, "unison-synced");
await parsingPin.promise;
await handleUnisonStreamEvent(pinned.videoId, {
  stage: "personal",
  found: true,
  data: { ...answer, id: 2, userVote: 1, format: "lrc", lyrics: "[00:01.00]Personal" },
});
endUnisonStream(pinned.videoId);
delayedParse.resolve(undefined);
const replacement = await pin;
assert.equal(replacement?.unisonData?.lyricsId, 2);
assert.equal(replacement?.unisonData?.vote, 1);
assert.equal(replacement?.lyrics?.[0].words, "Personal");
assert.equal(await getLyrics(pinned, "unison-synced"), replacement);
