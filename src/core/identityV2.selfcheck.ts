import assert from "node:assert/strict";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { canonicalJson, deviceKeyIdOf, ecPublicJwkOf, pqPublicKeyOf, signHybrid } from "@core/identityV2";

// Test-only keys from unison/src/utils/__fixtures__/identity-v2-vectors.json.
const VECTOR = {
  ecPrivateJwk: {
    kty: "EC",
    crv: "P-384",
    x: "ploE5_1F8oaQ8bhh1SafS5bDMVRIH6OcGTBFPJ8fT-C9Y8JS9EciSt6o8aNczHKC",
    y: "21NazO9w2PpgsEBY0Nty1VrTR0ks1ZbRdtIIBUs0V7AOn_p2X0DI6ar2ukcHv_X-",
    d: "cOSRF9uIPc_9Yj86NAfre1J2SivS1hqfghmFXpRXsi0DHdZyYW2k3XCC7v2jK3XZ",
  },
  pqSeed: "CQ73N9BL4idSQm0+9hRF8oUKVGk8VcU+IEu35TCQBjs=",
  deviceKeyId: "b9b79c960fec0295634c846f15a4b42e44c8fcd3f060593f386f4e98d95be1b1",
  payload: {
    themeId: "example-theme",
    rating: 5,
    v: 2,
    aud: "theme-store",
    route: "POST /api/rate/example-theme",
    keyId: "41ee0991a4012c4b545b68fa5535504515ffa26f0b0e6352850fd815fe8f6b2a",
    deviceKeyId: "b9b79c960fec0295634c846f15a4b42e44c8fcd3f060593f386f4e98d95be1b1",
    timestamp: 1767225600000,
    nonce: "0f8e3b1c-6c4e-4d0b-9d3e-2a7f5c1b9e44",
  },
  canonicalPayload:
    '{"aud":"theme-store","deviceKeyId":"b9b79c960fec0295634c846f15a4b42e44c8fcd3f060593f386f4e98d95be1b1","keyId":"41ee0991a4012c4b545b68fa5535504515ffa26f0b0e6352850fd815fe8f6b2a","nonce":"0f8e3b1c-6c4e-4d0b-9d3e-2a7f5c1b9e44","rating":5,"route":"POST /api/rate/example-theme","themeId":"example-theme","timestamp":1767225600000,"v":2}',
};

const fromBase64 = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value), char => char.charCodeAt(0));

const message = new TextEncoder().encode(canonicalJson(VECTOR.payload));
assert.equal(canonicalJson(VECTOR.payload), VECTOR.canonicalPayload, "canonical JSON matches the server's bytes");

const ecPublicKey = ecPublicJwkOf(VECTOR.ecPrivateJwk);
const pqPublicKey = pqPublicKeyOf(VECTOR.pqSeed);
assert.equal(await deviceKeyIdOf(ecPublicKey, pqPublicKey), VECTOR.deviceKeyId, "deviceKeyId matches the vector");

const { deviceKeyId, ecPrivateJwk, pqSeed } = VECTOR;
const signed = await signHybrid(VECTOR.payload, { deviceKeyId, ecPrivateJwk, pqSeed });
const ecSignature = fromBase64(signed.ecSignature);
const pqSignature = fromBase64(signed.pqSignature);
assert.equal(ecSignature.length, 96, "the P-384 signature is raw r || s");
assert.equal(pqSignature.length, 3309, "the ML-DSA-65 signature has the FIPS 204 length");

const ecVerifier = await crypto.subtle.importKey("jwk", ecPublicKey, { name: "ECDSA", namedCurve: "P-384" }, false, [
  "verify",
]);
assert.ok(
  await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-384" }, ecVerifier, ecSignature, message),
  "the P-384 signature verifies over the canonical bytes"
);
assert.ok(
  ml_dsa65.verify(pqSignature, message, fromBase64(pqPublicKey), {
    context: new TextEncoder().encode("better-lyrics/v2/request"),
  }),
  "the ML-DSA-65 signature verifies with the request context"
);

console.log("identityV2 self-check passed");

const { deviceToken } = await import("@core/deviceSession");
const device = { ...VECTOR, keyId: VECTOR.payload.keyId };
const cache: Record<string, unknown> = {};
Object.defineProperty(globalThis, "chrome", {
  value: {
    storage: {
      session: {
        get: async () => cache,
        set: async (items: object) => Object.assign(cache, items),
      },
    },
  },
});
const calls: string[] = [];
let unknownDeviceResponses = 0;
globalThis.fetch = async (url, init) => {
  const path = new URL(String(url)).pathname;
  calls.push(path);
  if (path === "/auth/challenge") return Response.json({ data: { nonce: "challenge-" + calls.length } });
  const body = JSON.parse(String(init?.body));
  if (path === "/auth/device") {
    assert.equal(body.payload.nonce, "challenge-" + (calls.length - 1));
    assert.equal(body.payload.route, "POST /auth/device");
    assert.ok(body.pqSignature && body.ecSignature);
    if (unknownDeviceResponses > 0) {
      unknownDeviceResponses--;
      return Response.json({ code: "DEVICE_UNKNOWN" }, { status: 401 });
    }
  } else {
    assert.equal(path, "/auth/refresh");
    assert.deepEqual(body, { refreshToken: "refresh2" });
  }
  return Response.json({
    data: {
      keyId: device.keyId,
      deviceKeyId,
      expiresAt: Date.now() / 1000 + 900,
      accessToken: "write" + calls.length,
      lyricsToken: "read" + calls.length,
      storeToken: "jwt" + calls.length,
      refreshToken: "refresh" + calls.length,
    },
  });
};
const denied = async () => assert.fail("unexpected denial");
assert.equal(await deviceToken(device, "lyricsToken", undefined, denied), null);
assert.deepEqual(calls, [], "a passive read must not open a session");
assert.deepEqual(
  await Promise.all([
    deviceToken(device, "lyricsToken", undefined, denied),
    deviceToken(device, "accessToken", undefined, denied),
  ]),
  ["read2", "write2"]
);
// The first lookup can reuse the cache. Both callers joining it after a 401 need one shared rotation.
assert.deepEqual(
  await Promise.all([
    deviceToken(device, "accessToken", undefined, denied),
    deviceToken(device, "storeToken", "jwt2", denied),
    deviceToken(device, "lyricsToken", "read2", denied),
  ]),
  ["write2", "jwt3", "read3"]
);
assert.equal(await deviceToken(device, "lyricsToken", "read2", denied), "read3");
assert.deepEqual(calls, ["/auth/challenge", "/auth/device", "/auth/refresh"]);

// A rejected read must not trigger a refresh on every song or hold back an explicit write.
const loginFetch = globalThis.fetch;
let refreshAttempts = 0;
globalThis.fetch = async () => {
  refreshAttempts++;
  return new Response(null, { status: 503 });
};
assert.equal(await deviceToken(device, "lyricsToken", "read3", denied), null);
assert.equal(await deviceToken(device, "lyricsToken", undefined, denied), null);
assert.equal(refreshAttempts, 1);
await deviceToken(device, "accessToken", "write3", denied);
assert.equal(refreshAttempts, 2);
globalThis.fetch = loginFetch;

// Both callers should finish on the same fresh login after a successful rebind.
delete cache.identitySession;
calls.length = 0;
unknownDeviceResponses = 1;
let rebinds = 0;
const rebind = async (code: string) => {
  assert.equal(code, "DEVICE_UNKNOWN");
  rebinds++;
  return true;
};
assert.deepEqual(
  await Promise.all([
    deviceToken(device, "accessToken", undefined, rebind),
    deviceToken(device, "storeToken", undefined, rebind),
  ]),
  ["write4", "jwt4"]
);
assert.equal(rebinds, 1);

delete cache.identitySession;
unknownDeviceResponses = 2;
assert.equal(await deviceToken(device, "accessToken", undefined, rebind), null);
assert.equal(rebinds, 2, "a second denial must not trigger another rebind");
