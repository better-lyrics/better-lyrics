import assert from "node:assert/strict";

const local: Record<string, unknown> = {};
const ORIGIN = "https://music.youtube.com";

Object.assign(globalThis, {
  location: { origin: ORIGIN },
  chrome: {
    storage: {
      local: {
        get: async (keys: string[]) =>
          Object.fromEntries(keys.filter(key => key in local).map(key => [key, structuredClone(local[key])])),
        set: async (items: Record<string, unknown>) => void Object.assign(local, structuredClone(items)),
        remove: async (keys: string | string[]) => {
          for (const key of [keys].flat()) delete local[key];
        },
      },
    },
  },
});

const { getIdentity } = await import("@core/keyIdentity");
const { generateDeviceKey } = await import("@core/identityV2");
const { fetchAsListener, getUnisonSession } = await import("./session");
assert.equal(await getUnisonSession(), null);
assert.deepEqual(local, {}, "listening alone creates no identity or device");
const identity = await getIdentity();
assert.equal(await getUnisonSession(), null);
assert.equal(local.identityDeviceV2, undefined);
local.identityDeviceV2 = { ...(await generateDeviceKey()), keyId: identity.keyId, bound: true };
const refused: string[] = [];
let offline = false;
Object.assign(chrome, {
  runtime: {
    sendMessage: async ({ task }: { task: { kind: string; refused?: string } }) => {
      assert.equal(task.kind, "lyricsToken");
      if (task.refused) refused.push(task.refused);
      return offline ? null : task.refused ? "second" : "first";
    },
  },
});
const seen: Headers[] = [];
globalThis.fetch = async (_url, init) => {
  const headers = new Headers(init?.headers);
  seen.push(headers);
  return new Response("{}", { status: headers.get("authorization") === "Bearer first" ? 401 : 200 });
};
const url = "https://unison.betterlyrics.org/rankings?v=abcdefghijk";
assert.equal((await fetchAsListener(url)).status, 200);
assert.deepEqual(refused, ["first"]);
assert.deepEqual(
  seen.map(h => h.get("authorization")),
  ["Bearer first", "Bearer second"]
);
offline = true;
await fetchAsListener(url, { headers: { authorization: "Bearer stale" } });
assert.equal(seen[2].get("authorization"), null);
assert.equal(seen[2].get("x-key-id"), identity.keyId);
await assert.rejects(fetchAsListener("https://other.invalid/lyrics"));
assert.equal(seen.length, 3);
