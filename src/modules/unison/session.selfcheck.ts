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

interface Call {
  path: string;
  headers: Headers;
  body: unknown;
}

const calls: Call[] = [];
let issued = 0;
let sessionStatus = 200;
let sessionCode: string | null = null;
const refusedTokens = new Set<string>();

globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(String(input));
  const headers = new Headers(init.headers);
  calls.push({ path: url.pathname, headers, body: init.body ? JSON.parse(String(init.body)) : null });
  if (url.pathname === "/auth/challenge")
    return Response.json({ success: true, data: { nonce: `nonce-${calls.length}-0123456789` } });
  if (url.pathname === "/auth/session") {
    if (sessionStatus !== 200) return Response.json({ success: false, code: sessionCode }, { status: sessionStatus });
    issued++;
    const expiresAt = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60;
    return Response.json({ success: true, data: { sessionToken: `token-${issued}`, expiresAt } });
  }
  const bearer = headers.get("authorization")?.slice("Bearer ".length);
  return new Response("{}", { status: bearer && refusedTokens.has(bearer) ? 401 : 200 });
};

const { getIdentity } = await import("@core/keyIdentity");
const { fetchAsListener, getUnisonSession, noteUnisonKeyRegistered } = await import("@modules/unison/session");

const { keyId } = await getIdentity();
const authCalls = () => calls.filter(call => call.path.startsWith("/auth/")).length;
const state = () => local.unisonSession as { session?: Record<string, unknown>; backoff?: unknown };
const reset = (): void => {
  calls.length = 0;
};

// -- Getting a session --------------------------
{
  const [a, b] = await Promise.all([getUnisonSession(), getUnisonSession()]);
  assert.equal(a, "token-1");
  assert.equal(b, "token-1");
  assert.equal(authCalls(), 2, "concurrent lookups share one challenge and one session request");
  const signed = calls.find(call => call.path === "/auth/session")?.body as {
    payload: Record<string, unknown>;
    publicKey?: unknown;
  };
  assert.equal(signed.payload.origin, ORIGIN, "the signed origin is the one this context's requests carry");
  assert.equal(signed.payload.nonce, "nonce-1-0123456789", "the challenge's nonce is what gets signed");
  assert.equal(signed.payload.keyId, keyId);
  assert.equal(signed.publicKey, undefined, "listening alone never registers a key");

  reset();
  assert.equal(await getUnisonSession(), "token-1");
  assert.equal(authCalls(), 0, "a stored session is reused");
}

// -- Refresh and identity changes --------------------------
{
  reset();
  local.unisonSession = { session: { ...state().session, refreshAt: Date.now() - 1 } };
  assert.equal(await getUnisonSession(), "token-2", "a session near its expiry is replaced");

  reset();
  local.unisonSession = { session: { ...state().session, keyId: "f".repeat(64) } };
  assert.equal(await getUnisonSession(), "token-3", "a session for another identity is never sent");
}

// -- Failures back off --------------------------
{
  reset();
  sessionStatus = 503;
  local.unisonSession = { session: { ...state().session, refreshAt: Date.now() - 1 } };
  assert.equal(await getUnisonSession(), "token-3", "a failed refresh keeps sending the unexpired token");
  assert.equal(await getUnisonSession(), "token-3");
  assert.equal(authCalls(), 2, "after a failure, no new attempt until the backoff ends");

  reset();
  sessionCode = "PUBLIC_KEY_REQUIRED";
  sessionStatus = 400;
  local.unisonSession = {};
  assert.equal(await getUnisonSession(), null);
  assert.equal(await getUnisonSession(), null);
  assert.equal(authCalls(), 2, "a key Unison has never seen is not asked about on every song");
  sessionStatus = 200;
  await noteUnisonKeyRegistered();
  assert.equal(await getUnisonSession(), "token-4", "a key that just voted gets a session right away");
}

// -- Reads --------------------------
{
  reset();
  const response = await fetchAsListener("https://unison.test/rankings?v=abc");
  assert.equal(response.status, 200);
  const read = calls.find(call => call.path === "/rankings");
  assert.equal(read?.headers.get("authorization"), "Bearer token-4");
  assert.equal(read?.headers.has("x-key-id"), false, "the session stands in for the key id");

  reset();
  refusedTokens.add("token-4");
  local.unisonSession = { session: { ...state().session, obtainedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 } };
  assert.equal((await fetchAsListener("https://unison.test/rankings?v=abc")).status, 200);
  const reads = calls.filter(call => call.path === "/rankings").map(call => call.headers.get("authorization"));
  assert.deepEqual(reads, ["Bearer token-4", "Bearer token-5"], "a refused session is renewed once and retried");

  reset();
  refusedTokens.add("token-5");
  await fetchAsListener("https://unison.test/rankings?v=abc");
  const last = calls.filter(call => call.path === "/rankings").at(-1);
  assert.equal(last?.headers.get("x-key-id"), keyId, "a read whose session cannot be renewed goes on without one");
  reset();
  await fetchAsListener("https://unison.test/rankings?v=abc");
  assert.equal(authCalls(), 0, "a token refused as soon as it was issued starts the backoff");
}
