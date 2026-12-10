import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

// -- Types ------------------------------------

interface EcPublicJwk {
  kty: "EC";
  crv: "P-384";
  x: string;
  y: string;
}

export interface DeviceCertificate {
  cert: {
    v: 2;
    keyId: string;
    deviceKeyId: string;
    p256BoundAt: number | null;
    issuedAt: number;
    notAfter: number;
    [key: string]: unknown;
  };
  ecSignature: string;
  pqSignature: string;
}

export interface DeviceKeyMaterial {
  deviceKeyId: string;
  ecPrivateJwk: JsonWebKey;
  pqSeed: string;
}

interface HybridSignature {
  ecSignature: string;
  pqSignature: string;
}

interface PqKeys {
  publicKey: string;
  secretKey: Uint8Array;
}

// -- Constants --------------------------------

const REQUEST_CONTEXT = new TextEncoder().encode("better-lyrics/v2/request");
const EC_PARAMS: EcKeyGenParams = { name: "ECDSA", namedCurve: "P-384" };
const EC_SIGN_PARAMS: EcdsaParams = { name: "ECDSA", hash: "SHA-384" };
const PQ_SEED_BYTES = 32;

const pqKeyCache = new Map<string, PqKeys>();
const ecKeyCache = new Map<string, Promise<CryptoKey>>();

// -- Keys -------------------------------------

export async function generateDeviceKey(): Promise<DeviceKeyMaterial> {
  const pair = await crypto.subtle.generateKey(EC_PARAMS, true, ["sign", "verify"]);
  const ecPrivateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pqSeed = bytesToBase64(crypto.getRandomValues(new Uint8Array(PQ_SEED_BYTES)));
  const deviceKeyId = await deviceKeyIdOf(ecPublicJwkOf(ecPrivateJwk), pqKeysFromSeed(pqSeed).publicKey);
  return { deviceKeyId, ecPrivateJwk, pqSeed };
}

export function ecPublicJwkOf(jwk: JsonWebKey): EcPublicJwk {
  return { kty: "EC", crv: "P-384", x: jwk.x ?? "", y: jwk.y ?? "" };
}

export function pqPublicKeyOf(pqSeed: string): string {
  return pqKeysFromSeed(pqSeed).publicKey;
}

export async function deviceKeyIdOf(ecPublicKey: EcPublicJwk, pqPublicKey: string): Promise<string> {
  const canonical = canonicalJson({ ec: ecPublicJwkOf(ecPublicKey), pq: pqPublicKey });
  return bufferToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
}

export function isDeviceKeyMaterial(value: unknown): value is DeviceKeyMaterial {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const jwk = candidate.ecPrivateJwk as Record<string, unknown> | undefined;
  return (
    typeof candidate.deviceKeyId === "string" &&
    /^[0-9a-f]{64}$/.test(candidate.deviceKeyId) &&
    typeof candidate.pqSeed === "string" &&
    !!jwk &&
    jwk.kty === "EC" &&
    jwk.crv === "P-384" &&
    typeof jwk.d === "string"
  );
}

export function isDeviceCertificate(value: unknown): value is DeviceCertificate {
  if (!value || typeof value !== "object") return false;
  const { cert, ecSignature, pqSignature } = value as Record<string, unknown>;
  if (!cert || typeof cert !== "object") return false;
  if (typeof ecSignature !== "string" || typeof pqSignature !== "string") return false;
  const body = cert as Record<string, unknown>;
  return (
    body.v === 2 &&
    typeof body.keyId === "string" &&
    typeof body.deviceKeyId === "string" &&
    (body.p256BoundAt === null || Number.isSafeInteger(body.p256BoundAt)) &&
    Number.isSafeInteger(body.issuedAt) &&
    Number.isSafeInteger(body.notAfter)
  );
}

// -- Signing ----------------------------------

/** P-384 (IEEE P1363 `r || s`) and ML-DSA-65 over the same canonical bytes. */
export async function signHybrid(payload: object, device: DeviceKeyMaterial): Promise<HybridSignature> {
  const message = new TextEncoder().encode(canonicalJson(payload));
  const ecKey = await ecSigningKey(device);
  const ecSignature = await crypto.subtle.sign(EC_SIGN_PARAMS, ecKey, message);
  const pqSignature = ml_dsa65.sign(message, pqKeysFromSeed(device.pqSeed).secretKey, { context: REQUEST_CONTEXT });
  return { ecSignature: bytesToBase64(new Uint8Array(ecSignature)), pqSignature: bytesToBase64(pqSignature) };
}

/** Whether a P-384 private key verifies against its own public half, as a damaged `d` would not. */
export async function isEcKeyPair(privateJwk: JsonWebKey): Promise<boolean> {
  const probe = new TextEncoder().encode("better-lyrics/v2/key-check");
  const privateKey = await crypto.subtle.importKey("jwk", privateJwk, EC_PARAMS, false, ["sign"]);
  const publicKey = await crypto.subtle.importKey("jwk", ecPublicJwkOf(privateJwk), EC_PARAMS, false, ["verify"]);
  const signature = await crypto.subtle.sign(EC_SIGN_PARAMS, privateKey, probe);
  return crypto.subtle.verify(EC_SIGN_PARAMS, publicKey, signature, probe);
}

function ecSigningKey(device: DeviceKeyMaterial): Promise<CryptoKey> {
  const cached = ecKeyCache.get(device.deviceKeyId);
  if (cached) return cached;
  const imported = crypto.subtle.importKey("jwk", device.ecPrivateJwk, EC_PARAMS, false, ["sign"]);
  ecKeyCache.set(device.deviceKeyId, imported);
  imported.catch(() => ecKeyCache.delete(device.deviceKeyId));
  return imported;
}

function pqKeysFromSeed(pqSeed: string): PqKeys {
  const cached = pqKeyCache.get(pqSeed);
  if (cached) return cached;
  const seed = base64ToBytes(pqSeed);
  if (seed.length !== PQ_SEED_BYTES) throw new Error("ML-DSA seed must be 32 bytes");
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  const keys = { publicKey: bytesToBase64(publicKey), secretKey };
  pqKeyCache.set(pqSeed, keys);
  return keys;
}

// -- Encoding ---------------------------------

/** Sorted keys, no whitespace, `undefined` fields dropped. The signed bytes are its UTF-8 form. */
export function canonicalJson(obj: unknown): string {
  if (obj === null || typeof obj !== "object") {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return `[${obj.map(canonicalJson).join(",")}]`;
  }
  const record = obj as Record<string, unknown>;
  const sorted = Object.keys(record)
    .filter(k => record[k] !== undefined)
    .sort();
  return `{${sorted.map(k => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(",")}}`;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
}
