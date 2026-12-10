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
