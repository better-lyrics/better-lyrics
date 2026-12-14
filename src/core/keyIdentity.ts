import { deviceToken, type TokenKind } from "@core/deviceSession";
import {
  THEME_STORE_API_URL,
  IDENTITY_ACTIONS,
  IDENTITY_ADJECTIVES,
  IDENTITY_NOUNS,
  UNISON_API_BASE_URL,
} from "@constants";
import { getLocalStorage } from "@core/storage";
import { warnCore } from "@core/logger";
import {
  bufferToHex,
  bytesToBase64,
  canonicalJson,
  type DeviceKeyMaterial,
  deviceKeyIdOf,
  ecPublicJwkOf,
  generateDeviceKey,
  isEcKeyPair,
  isDeviceKeyMaterial,
  pqPublicKeyOf,
  signHybrid,
} from "@core/identityV2";

// -- Types ------------------------------------

interface KeyIdentity {
  keyId: string;
  publicKey: JsonWebKey;
  privateKey: JsonWebKey;
  createdAt: number;
}

type V1Fields = {
  timestamp: number;
  nonce: string;
  keyId: string;
};

type V2Fields = V1Fields & {
  v: 2;
  aud: string;
  route: string;
  deviceKeyId: string;
};

interface SignedV1Body<T> {
  payload: T & V1Fields;
  signature: string;
  publicKey: JsonWebKey;
}

interface SignedV2Body<T> {
  payload: T & V2Fields;
  ecSignature: string;
  pqSignature: string;
}

type SignedBody<T = Record<string, unknown>> = SignedV1Body<T> | SignedV2Body<T>;

/** Which server a signed request goes to. The Store accepts JWTs or legacy P-256 requests. */
type IdentityServer = "unison" | "store";

/** The service and route a v2 body is signed for, so it can't be replayed anywhere else. */
interface SignedEndpoint {
  aud: string;
  route: string;
}

interface DeviceKeyState extends DeviceKeyMaterial {
  keyId: string;
  bound?: boolean;
}

type BoundDevice = DeviceKeyState;

interface MigrationHold {
  keyId: string;
  failures: number;
  retryAt: number;
  revoked?: boolean;
  /** Unison's error code when it refused the last binding; absent after network or server failures. */
  code?: string;
}

type BindOutcome =
  | { kind: "bound" }
  | { kind: "taken" }
  | { kind: "transient" }
  | { kind: "rejected"; status: number; code: string | null };

/** An export key: bound to the identity with `kind: "export"`, it can vouch for a new browser. */
interface ExportKeyState extends DeviceKeyMaterial {
  keyId: string;
}

type ExportBindOutcome = "bound" | "stale" | "failed";

interface IdentityExport {
  // Still 1: released versions accept version 1 and ignore `exportKey`, so new files import there.
  version: 1;
  keyId: string;
  publicKey: JsonWebKey;
  privateKey: JsonWebKey;
  exportedAt: number;
  certificate?: string;
  exportKey?: DeviceKeyMaterial;
}

interface ExportedIdentity {
  json: string;
  /** False when the file only holds the P-256 key, because no export key could be bound. */
  hasExportKey: boolean;
}

/** Why an identity file was refused. The options page shows each reason in the UI language. */
export class IdentityFileError extends Error {
  constructor(
    readonly reason: "format" | "corrupted",
    message: string
  ) {
    super(message);
  }
}

// -- Constants --------------------------------

const STORAGE_KEY = "userIdentity";
const REGISTERED_KEY = "identityRegistered";
const CERTIFICATE_KEY = "keyCertificate";
const DISPLAY_NAME_KEY = "identityDisplayName";
const DEVICE_KEY = "identityDeviceV2";
const MIGRATION_HOLD_KEY = "identityDeviceV2Hold";
const EXPORT_KEY = "identityExportKeyV2";
const ECDSA_PARAMS: EcKeyGenParams = { name: "ECDSA", namedCurve: "P-256" };
const HASH_ALGORITHM = "SHA-256";
const IDENTITY_REQUEST_TIMEOUT_MS = 15_000;
const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 6 * 60 * 60 * 1000;
const REJECTED_RETRY_MS = 24 * 60 * 60 * 1000;
const AUDIENCES: Record<IdentityServer, string> = { unison: "unison", store: "theme-store" };

let cachedIdentity: Promise<KeyIdentity> | null = null;
let importCount = 0;
let identityCommits: Promise<unknown> = Promise.resolve();

function queueIdentityCommit<T>(commit: () => Promise<T>): Promise<T> {
  const run = identityCommits.then(commit);
  identityCommits = Promise.allSettled([run]);
  return run;
}

// -- Public API -------------------------------

export async function getStoredKeyId(): Promise<string | null> {
  return (await loadFromStorage())?.keyId ?? null;
}

export function getIdentity(): Promise<KeyIdentity> {
  watchStoredIdentity();
  if (cachedIdentity) return cachedIdentity;
  const pending: Promise<KeyIdentity> = loadOrCreateIdentity().catch(error => {
    if (cachedIdentity === pending) cachedIdentity = null;
    throw error;
  });
  cachedIdentity = pending;
  return pending;
}

let watchingStoredIdentity = false;
let lastWrittenKeyId: string | null = null;

/**
 * Drops this context's cached identity when another context stores a different one, as an import
 * in the options page does. The background runs every device task, so it must sign with the
 * identity that is in storage now, not the one it loaded at startup.
 */
function watchStoredIdentity(): void {
  if (watchingStoredIdentity || typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
  watchingStoredIdentity = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[STORAGE_KEY];
    if (area !== "local" || !change) return;
    const keyIdOf = (value: unknown): unknown => (value as Partial<KeyIdentity> | undefined)?.keyId;
    const storedKeyId = keyIdOf(change.newValue);
    // This context's own write already updated the cache. The marker is used once, so a later change
    // back to the same identity from another context still counts.
    const isOwnWrite = storedKeyId === lastWrittenKeyId;
    lastWrittenKeyId = null;
    if (storedKeyId === keyIdOf(change.oldValue) || isOwnWrite) return;
    // Counts as an import here too, so a migration or load already under way gives up its result.
    importCount++;
    cachedIdentity = null;
  });
}

async function loadOrCreateIdentity(): Promise<KeyIdentity> {
  const importsAtStart = importCount;
  const importedMeanwhile = (): boolean => importCount !== importsAtStart;
  const stored = await loadFromStorage();
  if (importedMeanwhile()) return getIdentity();
  if (stored) return stored;

  const generated = await generateKeyIdentity();
  const storedMeanwhile = await loadFromStorage();
  if (importedMeanwhile()) return getIdentity();
  if (storedMeanwhile) return storedMeanwhile;

  const saved = await queueIdentityCommit(async () => {
    if (importedMeanwhile()) return false;
    await saveToStorage(generated);
    return true;
  });
  return saved ? generated : getIdentity();
}

interface SignPayloadOptions {
  nonce?: string;
}

/** Signs with the device key once this browser has one bound, and with the P-256 key until then. */
async function signPayload<T extends Record<string, unknown>>(
  data: T,
  endpoint: SignedEndpoint
): Promise<SignedBody<T>> {
  const identity = await getIdentity();
  const device = await deviceForSigning(identity);
  return device ? signV2(data, identity.keyId, device, endpoint) : signV1(data, identity);
}

function endpointFor(server: IdentityServer, method: string, url: string): SignedEndpoint {
  return { aud: AUDIENCES[server], route: `${method.toUpperCase()} ${new URL(url).pathname}` };
}

/** Always P-256. For partners that have not moved to v2 yet. */
export async function signPayloadV1<T extends Record<string, unknown>>(
  data: T,
  options?: SignPayloadOptions
): Promise<SignedV1Body<T>> {
  return signV1(data, await getIdentity(), options?.nonce);
}

function isSignedV2<T>(signed: SignedBody<T>): signed is SignedV2Body<T> {
  return "ecSignature" in signed;
}

async function signV1<T extends Record<string, unknown>>(
  data: T,
  identity: KeyIdentity,
  nonce?: string
): Promise<SignedV1Body<T>> {
  const payload = {
    ...data,
    timestamp: Date.now(),
    nonce: nonce ?? crypto.randomUUID(),
    keyId: identity.keyId,
  };
  return { payload, signature: await signWithP256(payload, identity), publicKey: identity.publicKey };
}

async function signV2<T extends Record<string, unknown>>(
  data: T,
  keyId: string,
  device: DeviceKeyMaterial,
  endpoint: SignedEndpoint
): Promise<SignedV2Body<T>> {
  const payload = {
    ...data,
    v: 2 as const,
    aud: endpoint.aud,
    route: endpoint.route,
    keyId,
    deviceKeyId: device.deviceKeyId,
    timestamp: Date.now(),
    nonce: crypto.randomUUID(),
  };
  return { payload, ...(await signHybrid(payload, device)) };
}

async function signWithP256(payload: object, identity: KeyIdentity): Promise<string> {
  const payloadBuffer = new TextEncoder().encode(canonicalJson(payload));
  const privateKey = await crypto.subtle.importKey("jwk", identity.privateKey, ECDSA_PARAMS, false, ["sign"]);
  const signatureBuffer = await crypto.subtle.sign({ name: "ECDSA", hash: HASH_ALGORITHM }, privateKey, payloadBuffer);
  return bytesToBase64(new Uint8Array(signatureBuffer));
}

/**
 * The identity file. Besides the P-256 key it carries an export key bound to the identity, which
 * vouches for the browser the file is imported into. Without a bound export key (offline, this
 * browser not upgraded yet, the identity at its export key limit) the file holds only the P-256 key.
 */
export async function exportIdentity(): Promise<ExportedIdentity> {
  const identity = await getIdentity();
  const [certificate, exportKey] = await Promise.all([getCertificate(), exportKeyFor(identity.keyId)]);

  const exportData: IdentityExport = {
    version: 1,
    keyId: identity.keyId,
    publicKey: identity.publicKey,
    privateKey: identity.privateKey,
    exportedAt: Date.now(),
    certificate: certificate ?? undefined,
    exportKey: exportKey
      ? { deviceKeyId: exportKey.deviceKeyId, ecPrivateJwk: exportKey.ecPrivateJwk, pqSeed: exportKey.pqSeed }
      : undefined,
  };

  return { json: JSON.stringify(exportData, null, 2), hasExportKey: exportKey !== null };
}

export async function importIdentity(json: string): Promise<KeyIdentity> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new IdentityFileError("format", "Invalid JSON format");
  }

  if (!isValidIdentityExport(parsed)) {
    throw new IdentityFileError("format", "Invalid identity export format");
  }

  const computedKeyId = await hashPublicKey(parsed.publicKey);
  if (computedKeyId !== parsed.keyId) {
    throw new IdentityFileError("corrupted", "Key ID mismatch - file may be corrupted");
  }
  if (parsed.exportKey && !(await isMatchingKeyMaterial(parsed.exportKey))) {
    throw new IdentityFileError("corrupted", "Export key mismatch - file may be corrupted");
  }

  const identity: KeyIdentity = {
    keyId: parsed.keyId,
    publicKey: parsed.publicKey,
    privateKey: parsed.privateKey,
    createdAt: Date.now(),
  };

  importCount++;
  const committed = queueIdentityCommit(() => commitImportedIdentity(identity, parsed.certificate, parsed.exportKey));
  cachedIdentity = committed;
  try {
    await committed;
  } catch (error) {
    if (cachedIdentity === committed) cachedIdentity = null;
    throw error;
  }
  invalidateDisplayName();

  return identity;
}

async function commitImportedIdentity(
  identity: KeyIdentity,
  certificate: string | undefined,
  exportKey: DeviceKeyMaterial | undefined
): Promise<KeyIdentity> {
  const previous = await loadFromStorage();
  await saveToStorage(identity);
  // Re-importing the same identity keeps this browser's device key: dropping it would bind a new one
  // and leave the old one counting toward the identity's device cap.
  const sameIdentity = previous?.keyId === identity.keyId;
  const stale = sameIdentity ? [REGISTERED_KEY, MIGRATION_HOLD_KEY] : [REGISTERED_KEY, DEVICE_KEY, MIGRATION_HOLD_KEY];
  // The file's export key vouches for this browser's device key when it is bound.
  if (exportKey) {
    await saveExportKey({ ...exportKey, keyId: identity.keyId });
  } else if (!sameIdentity) {
    stale.push(EXPORT_KEY);
  }
  await chrome.storage.local.remove(stale);
  if (certificate) {
    await setCertificate(certificate);
  } else {
    await clearCertificate();
  }
  return identity;
}

interface ResolvedProfile {
  displayName: string;
  avatarUrl: string | null;
}

let cachedResolvedProfile: Promise<ResolvedProfile | null> | null = null;
let lastSavedDisplayName: string | null = null;

async function fetchResolvedProfile(): Promise<ResolvedProfile | null> {
  try {
    const { keyId } = await getIdentity();
    const response = await fetchSigned("unison", `${UNISON_API_BASE_URL}/auth/nickname/me`, {});
    if (response.ok) {
      const json = (await response.json()) as {
        success?: boolean;
        data?: { displayName?: string; avatarUrl?: string | null };
      };
      if (json.success && typeof json.data?.displayName === "string") {
        const avatarUrl = json.data.avatarUrl;
        rememberDisplayName(keyId, json.data.displayName);
        return { displayName: json.data.displayName, avatarUrl: typeof avatarUrl === "string" ? avatarUrl : null };
      }
    }
  } catch (err) {
    warnCore(`resolveDisplayName fallback`, err);
  }
  return null;
}

function rememberResolvedProfile(pending: Promise<ResolvedProfile | null>): Promise<ResolvedProfile | null> {
  cachedResolvedProfile = pending;
  void pending.then(resolved => {
    if (resolved === null && cachedResolvedProfile === pending) cachedResolvedProfile = null;
  });
  return pending;
}

export function getResolvedProfile(): Promise<ResolvedProfile | null> {
  return cachedResolvedProfile ?? rememberResolvedProfile(fetchResolvedProfile());
}

async function getResolvedDisplayName(): Promise<string | null> {
  return (await getResolvedProfile())?.displayName ?? null;
}

export async function getDisplayName(): Promise<string> {
  const resolved = await getResolvedDisplayName();
  if (resolved !== null) return resolved;
  if (lastSavedDisplayName !== null) return lastSavedDisplayName;
  return getLastKnownDisplayName();
}

export async function getLastKnownDisplayName(): Promise<string> {
  const { keyId } = await getIdentity();
  const result = await getLocalStorage<{ [DISPLAY_NAME_KEY]?: { keyId?: unknown; displayName?: unknown } }>([
    DISPLAY_NAME_KEY,
  ]);
  const remembered = result[DISPLAY_NAME_KEY];
  if (remembered?.keyId === keyId && typeof remembered.displayName === "string") return remembered.displayName;
  return generatePetName(keyId);
}

function rememberDisplayName(keyId: string, displayName: string): void {
  chrome.storage.local
    .set({ [DISPLAY_NAME_KEY]: { keyId, displayName } })
    .catch(err => warnCore("Failed to remember the display name:", err));
}

export function invalidateDisplayName(newValue?: string): void {
  lastSavedDisplayName = newValue ?? null;
  if (newValue !== undefined) {
    getIdentity()
      .then(({ keyId }) => rememberDisplayName(keyId, newValue))
      .catch(err => warnCore("Failed to remember the display name:", err));
  }
  if (newValue === undefined) {
    cachedResolvedProfile = null;
    return;
  }
  const base = cachedResolvedProfile ?? fetchResolvedProfile();
  rememberResolvedProfile(base.then(profile => profile && { ...profile, displayName: newValue }));
}

export async function forgetDisplayName(): Promise<void> {
  invalidateDisplayName();
  await chrome.storage.local.remove(DISPLAY_NAME_KEY).catch(err => warnCore("Failed to forget the display name:", err));
}

async function isKeyRegistered(): Promise<boolean> {
  const result = await getLocalStorage<{ [REGISTERED_KEY]?: boolean }>([REGISTERED_KEY]);
  return result[REGISTERED_KEY] === true;
}

async function markKeyRegistered(): Promise<void> {
  await chrome.storage.local.set({ [REGISTERED_KEY]: true });
}

export async function getCertificate(): Promise<string | null> {
  const result = await getLocalStorage<{ [CERTIFICATE_KEY]?: string }>([CERTIFICATE_KEY]);
  return result[CERTIFICATE_KEY] ?? null;
}

export async function setCertificate(certificate: string): Promise<void> {
  await chrome.storage.local.set({ [CERTIFICATE_KEY]: certificate });
}

export async function hasCertificate(): Promise<boolean> {
  const cert = await getCertificate();
  return cert !== null;
}

async function clearCertificate(): Promise<void> {
  await chrome.storage.local.remove(CERTIFICATE_KEY);
}

// -- Signed Requests --------------------------

/** Only this narrow bearer can leave the extension via the lyrics Worker. */
export async function lyricsToken(refused?: string): Promise<string | null> {
  const keyId = await getStoredKeyId();
  if (!keyId) return null;
  const device = boundDevice(await loadDeviceState(), keyId);
  return device ? sessionToken(device.deviceKeyId, "lyricsToken", refused) : null;
}

async function sessionToken(deviceKeyId: string, kind: TokenKind, refused?: string): Promise<string | null> {
  if (!isDeviceOwner) return relayDeviceTask({ task: "token", deviceKeyId, kind, refused }, null);
  const identity = await getIdentity();
  const device = boundDevice(await loadDeviceState(), identity.keyId);
  if (!device || device.deviceKeyId !== deviceKeyId) return null;
  const token = await deviceToken(device, kind, refused, async code => {
    if (code === "DEVICE_REVOKED") await dropRevokedDevice(deviceKeyId);
    if (code !== "DEVICE_UNKNOWN" || kind === "lyricsToken") return false;
    const result = await migrateIdentity({ rebind: true });
    return result?.boundDeviceKeyId === deviceKeyId;
  });
  if ((await getIdentity()).keyId !== identity.keyId || (await loadDeviceState())?.deviceKeyId !== deviceKeyId)
    return null;
  return token;
}

interface SignedFetchOptions {
  sessionFields?: Record<string, unknown>;
  method?: "POST" | "PUT" | "DELETE";
  /** v1 only: send the public key until the server knows it, and remember once it does. */
  registerKey?: boolean;
  /** Extra top-level body fields, which may depend on the body version. */
  extend?: (signed: SignedV1Body<Record<string, unknown>>) => Record<string, unknown>;
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
}

interface SignedAttempt {
  response: Response;
  signed: SignedBody;
  sentPublicKey: boolean;
}

interface RetryPlan {
  publishKey?: boolean;
}

/**
 * Signs `data`, sends it, and recovers once from the identity errors a server can answer with:
 * a missing public key (v1) or an unknown device key.
 * Callers read the returned response as usual.
 */
export async function fetchSigned(
  server: IdentityServer,
  url: string,
  data: Record<string, unknown>,
  options: SignedFetchOptions = {}
): Promise<Response> {
  const target = new URL(url);
  const expected = server === "store" ? THEME_STORE_API_URL : UNISON_API_BASE_URL;
  if (target.origin !== new URL(expected).origin) throw new Error("Unexpected authentication origin");
  const identity = await getIdentity();
  const device = await deviceForSigning(identity);
  const sensitive =
    server === "unison" && ["/identity/devices/revoke", "/links/discord/start"].includes(target.pathname);
  if (device && !sensitive) {
    const kind = server === "store" ? "storeToken" : "accessToken";
    const body = JSON.stringify({ ...data, ...options.sessionFields });
    const send = options.fetcher ?? fetch;
    const request = (token: string) =>
      send(url, {
        method: options.method ?? "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body,
        redirect: "error",
      });
    const token = await sessionToken(device.deviceKeyId, kind);
    if (!token) throw new Error("Could not open device session");
    const response = await request(token);
    if (response.status !== 401) return response;
    const next = await sessionToken(device.deviceKeyId, kind, token);
    return next && next !== token ? request(next) : response;
  }
  const hold = await loadHold();
  if (!device && hold?.keyId === identity.keyId && hold.revoked) throw new Error("This device was revoked");
  const first = await sendSigned(server, url, data, options, {});
  const plan = await retryPlanFor(server, first, options);
  if (!plan) return first.response;
  return (await sendSigned(server, url, data, options, plan)).response;
}

async function sendSigned(
  server: IdentityServer,
  url: string,
  data: Record<string, unknown>,
  options: SignedFetchOptions,
  plan: RetryPlan
): Promise<SignedAttempt> {
  const method = options.method ?? "POST";
  const signed: SignedBody =
    server === "store" ? await signPayloadV1(data) : await signPayload(data, endpointFor(server, method, url));
  const body: Record<string, unknown> = { ...signed };
  if (!isSignedV2(signed)) {
    if (options.registerKey && !plan.publishKey && (await isKeyRegistered())) delete body.publicKey;
    Object.assign(body, options.extend?.(signed));
  }

  const sentPublicKey = body.publicKey !== undefined;
  const response = await (options.fetcher ?? fetch)(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) {
    if (options.registerKey && sentPublicKey) await markKeyRegistered();
  }
  return { response, signed, sentPublicKey };
}

async function retryPlanFor(
  server: IdentityServer,
  attempt: SignedAttempt,
  options: SignedFetchOptions
): Promise<RetryPlan | null> {
  if (attempt.response.ok) return null;
  const code = await errorCodeOf(attempt.response);

  if (!isSignedV2(attempt.signed)) {
    const missingKey = options.registerKey && !attempt.sentPublicKey && code === "PUBLIC_KEY_REQUIRED";
    return missingKey && attempt.response.status === 400 ? { publishKey: true } : null;
  }

  switch (code) {
    case "DEVICE_UNKNOWN":
      await migrateIdentity({ rebind: true });
      return {};
    case "DEVICE_REVOKED":
      if (server === "unison") await dropRevokedDevice(attempt.signed.payload.deviceKeyId);
      return null;
    default:
      return null;
  }
}

// -- Device Keys (v2) -------------------------

type MigrationResult = { boundDeviceKeyId?: string; retryAt?: number } | null;
let migration: Promise<MigrationResult> | null = null;
let isDeviceOwner = false;

const DEVICE_TASK_ACTION = "identityDeviceTask";

type DeviceTask =
  | { task: "migrate"; force: boolean; rebind: boolean }
  | { task: "token"; deviceKeyId: string; kind: TokenKind; refused?: string }
  | { task: "exportKey"; keyId: string }
  | { task: "dropRevoked"; deviceKeyId: string };

/**
 * Makes this context the only one that creates, binds or drops the device key, and has the
 * others ask it. Storage has no lock across contexts, so two creating a key at once would each bind
 * one and keep only the last. Call it from the background.
 */
export function initDeviceKeyOwner(): void {
  isDeviceOwner = true;
  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request?.action !== DEVICE_TASK_ACTION) return false;
    runDeviceTask(request.task as DeviceTask).then(sendResponse, error => {
      warnCore("Device key task failed:", error);
      sendResponse(null);
    });
    return true;
  });
}

function runDeviceTask(task: DeviceTask): Promise<unknown> {
  switch (task.task) {
    case "migrate":
      return migrateIdentity({ force: task.force, rebind: task.rebind });
    case "token":
      return sessionToken(task.deviceKeyId, task.kind, task.refused);
    case "dropRevoked":
      return dropRevokedDevice(task.deviceKeyId);
    case "exportKey":
      return exportKeyFor(task.keyId);
  }
}

async function relayDeviceTask<T>(task: DeviceTask, fallback: T): Promise<T> {
  try {
    return ((await chrome.runtime.sendMessage({ action: DEVICE_TASK_ACTION, task })) ?? fallback) as T;
  } catch (error) {
    warnCore("Device key task could not reach the background:", error);
    return fallback;
  }
}

/**
 * Reports the key actually bound, the next retry time after a failure, or null for no change.
 * A locally bound key alone cannot confirm that Unison accepted a rebind.
 * `force` ignores the backoff left by earlier failures, `rebind` binds the current key again.
 */
function migrateIdentity(options: { force?: boolean; rebind?: boolean } = {}): Promise<MigrationResult> {
  const force = options.force ?? false;
  const rebind = options.rebind ?? false;
  if (!isDeviceOwner) return relayDeviceTask({ task: "migrate", force, rebind }, null);
  if (!migration) {
    migration = runMigration(force, rebind)
      .catch(error => {
        warnCore("Device key migration failed:", error);
        return null;
      })
      .finally(() => {
        migration = null;
      });
  }
  return migration;
}

/** Retry a previous binding or migrate an already registered identity. Startup alone never creates one. */
export async function maintainIdentity(force: boolean): Promise<number | null> {
  const keyId = await getStoredKeyId();
  if (!keyId) return null;
  const state = await loadDeviceState();
  if (state?.keyId !== keyId && !(await isKeyRegistered())) return null;
  return (await migrateIdentity({ force }))?.retryAt ?? null;
}

/** Drops a device key Unison reports as revoked and blocks signing until an identity is imported. */
async function dropRevokedDevice(deviceKeyId: string): Promise<void> {
  if (!isDeviceOwner) return relayDeviceTask({ task: "dropRevoked", deviceKeyId }, undefined);
  const dropped = await queueIdentityCommit(async () => {
    const state = await loadDeviceState();
    if (state?.deviceKeyId !== deviceKeyId) return false;
    await chrome.storage.local.remove(DEVICE_KEY);
    await saveHold({ keyId: state.keyId, failures: 0, retryAt: 0, revoked: true });
    return true;
  });
  if (dropped) warnCore("This browser's device key was revoked. Import the identity to sign in again.");
}

/** The machine-readable code of an error response, from `code`, a string `error`, or `error.code`. */
async function errorCodeOf(response: Response): Promise<string | null> {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  if (!body || typeof body !== "object") return null;
  const { code, error } = body as { code?: unknown; error?: unknown };
  if (typeof code === "string") return code;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return null;
}

async function deviceForSigning(identity: KeyIdentity): Promise<BoundDevice | null> {
  const device = boundDevice(await loadDeviceState(), identity.keyId);
  if (device) return device;
  await migrateIdentity();
  return boundDevice(await loadDeviceState(), identity.keyId);
}

async function runMigration(force: boolean, rebind: boolean): Promise<MigrationResult> {
  const identity = await getIdentity();
  const importsAtStart = importCount;
  const state = await loadDeviceState();
  if (!rebind && boundDevice(state, identity.keyId)) return null;

  const hold = await loadHold();
  if (hold?.keyId === identity.keyId) {
    if (hold.revoked) return null;
    if (!force && Date.now() < hold.retryAt) return { retryAt: hold.retryAt };
  }

  let device = state?.keyId === identity.keyId ? state : await storeNewDevice(identity.keyId, null);
  if (!device) return null;
  let outcome = await bindDevice(identity, device);
  if (outcome.kind === "taken") {
    device = await storeNewDevice(identity.keyId, device.deviceKeyId);
    if (!device) return null;
    outcome = await bindDevice(identity, device);
  }
  if (importCount !== importsAtStart) return null;

  if (outcome.kind === "bound") {
    await markDeviceBound(identity.keyId, device.deviceKeyId);
    await chrome.storage.local.remove(MIGRATION_HOLD_KEY);
    return { boundDeviceKeyId: device.deviceKeyId };
  }

  const failures = (hold?.keyId === identity.keyId ? hold.failures : 0) + 1;
  const delay =
    outcome.kind === "transient" ? Math.min(RETRY_BASE_MS * 4 ** (failures - 1), RETRY_MAX_MS) : REJECTED_RETRY_MS;
  const retryAt = Date.now() + delay;
  const code = outcome.kind === "rejected" ? (outcome.code ?? `HTTP_${outcome.status}`) : undefined;
  await saveHold({ keyId: identity.keyId, failures, retryAt, code });
  if (outcome.kind === "rejected" && outcome.status !== 404) {
    warnCore(`Device key binding refused (${outcome.code ?? outcome.status}). Staying on the original key for now.`);
  }
  return { retryAt };
}

/** Stores a fresh device key unless another context already stored one for this identity. */
async function storeNewDevice(keyId: string, replacing: string | null): Promise<DeviceKeyState | null> {
  const generated = await generateDeviceKey();
  return queueIdentityCommit(async () => {
    if ((await loadFromStorage())?.keyId !== keyId) return null;
    const current = await loadDeviceState();
    if (current?.keyId === keyId && current.deviceKeyId !== replacing) return current;
    const state: DeviceKeyState = { ...generated, keyId, bound: false };
    await saveDeviceState(state);
    return state;
  });
}

async function markDeviceBound(keyId: string, deviceKeyId: string): Promise<void> {
  await queueIdentityCommit(async () => {
    const state = await loadDeviceState();
    if (state?.keyId !== keyId || state.deviceKeyId !== deviceKeyId) return;
    await saveDeviceState({ ...state, bound: true });
  });
}

/**
 * Binds this browser's device key. An export key from an imported file vouches when there is one;
 * the P-256 key vouches otherwise, and also when Unison no longer accepts the export key.
 */
async function bindDevice(identity: KeyIdentity, device: DeviceKeyMaterial): Promise<BindOutcome> {
  const exportKey = await loadExportKey(identity.keyId);
  if (exportKey && exportKey.deviceKeyId !== device.deviceKeyId) {
    const outcome = await bindDeviceVia(identity, device, exportKey);
    if (outcome.kind !== "rejected" || outcome.code !== "VOUCHER_INVALID") return outcome;
    warnCore("The imported export key is no longer valid. Binding with the original key instead.");
    await dropExportKey(exportKey.deviceKeyId);
  }
  return bindDeviceVia(identity, device, null);
}

async function bindDeviceVia(
  identity: KeyIdentity,
  device: DeviceKeyMaterial,
  exportKey: ExportKeyState | null
): Promise<BindOutcome> {
  const { x, y, crv, kty } = identity.publicKey;
  const payload = {
    action: "bind",
    v: 2,
    aud: AUDIENCES.unison,
    route: "POST /identity/bind",
    keyId: identity.keyId,
    deviceKeyId: device.deviceKeyId,
    kind: "device",
    label: deviceLabel(),
    ecPublicKey: ecPublicJwkOf(device.ecPrivateJwk),
    pqPublicKey: pqPublicKeyOf(device.pqSeed),
    ...(exportKey ? { via: "export", voucherKeyId: exportKey.deviceKeyId } : { via: "p256" }),
    timestamp: Date.now(),
    nonce: crypto.randomUUID(),
  };
  const body = {
    payload,
    ...(await signHybrid(payload, device)),
    voucher: exportKey
      ? await signHybrid(payload, exportKey)
      : { signature: await signWithP256(payload, identity), publicKey: { kty, crv, x, y } },
  };

  let response: Response;
  try {
    response = await postIdentity("/identity/bind", body);
  } catch (error) {
    warnCore("Device key binding could not reach Unison:", error);
    return { kind: "transient" };
  }
  if (response.status >= 500) return { kind: "transient" };
  if (!response.ok) {
    const code = await errorCodeOf(response);
    return code === "DEVICE_KEY_TAKEN" ? { kind: "taken" } : { kind: "rejected", status: response.status, code };
  }
  const result = await response.json().catch(() => null);
  if (result?.data?.kind !== "device" || result.data.deviceKeyId !== device.deviceKeyId) {
    return { kind: "rejected", status: response.status, code: null };
  }
  return { kind: "bound" };
}

// -- Export Keys (v2) -------------------------

/**
 * This identity's export key, bound and vouched for by this browser's device key. Reuses the stored
 * one, since Unison caps export keys at 3 and binding the same key again is a no-op. Replaces it
 * once if Unison reports it revoked. Null when no export key can be bound right now. Runs in the
 * background like device key tasks, so two pages exporting at once share one key.
 */
async function exportKeyFor(keyId: string): Promise<ExportKeyState | null> {
  if (!isDeviceOwner) return relayDeviceTask({ task: "exportKey", keyId }, null);
  const identity = await getIdentity();
  return identity.keyId === keyId ? boundExportKey(identity) : null;
}

async function boundExportKey(identity: KeyIdentity): Promise<ExportKeyState | null> {
  const device = await deviceForSigning(identity);
  if (!device) return null;

  const stored = await loadExportKey(identity.keyId);
  const key = stored ?? (await storeNewExportKey(identity.keyId, null));
  if (!key) return null;
  const outcome = await bindExportKey(identity.keyId, key, device);
  if (outcome === "bound") return key;
  if (outcome === "failed" || !stored) return null;

  const replacement = await storeNewExportKey(identity.keyId, key.deviceKeyId);
  if (!replacement) return null;
  return (await bindExportKey(identity.keyId, replacement, device)) === "bound" ? replacement : null;
}

async function bindExportKey(
  keyId: string,
  exportKey: ExportKeyState,
  voucher: BoundDevice
): Promise<ExportBindOutcome> {
  const payload = {
    action: "bind",
    v: 2,
    aud: AUDIENCES.unison,
    route: "POST /identity/bind",
    keyId,
    deviceKeyId: exportKey.deviceKeyId,
    kind: "export",
    ecPublicKey: ecPublicJwkOf(exportKey.ecPrivateJwk),
    pqPublicKey: pqPublicKeyOf(exportKey.pqSeed),
    via: "device",
    voucherKeyId: voucher.deviceKeyId,
    timestamp: Date.now(),
    nonce: crypto.randomUUID(),
  };
  const body = { payload, ...(await signHybrid(payload, exportKey)), voucher: await signHybrid(payload, voucher) };

  let response: Response;
  try {
    response = await postIdentity("/identity/bind", body);
  } catch (error) {
    warnCore("Export key binding could not reach Unison:", error);
    return "failed";
  }
  if (response.ok) return "bound";
  const code = await errorCodeOf(response);
  warnCore(`Export key binding refused (${code ?? response.status})`);
  // The export key itself is revoked, or belongs to someone else: a new one can still be bound.
  return code === "DEVICE_REVOKED" || code === "DEVICE_KEY_TAKEN" ? "stale" : "failed";
}

/** Stores a fresh export key unless another context already replaced the one being replaced. */
async function storeNewExportKey(keyId: string, replacing: string | null): Promise<ExportKeyState | null> {
  const generated = await generateDeviceKey();
  return queueIdentityCommit(async () => {
    if ((await loadFromStorage())?.keyId !== keyId) return null;
    const current = await loadExportKey(keyId);
    if (current && current.deviceKeyId !== replacing) return current;
    const state: ExportKeyState = { ...generated, keyId };
    await saveExportKey(state);
    return state;
  });
}

async function dropExportKey(deviceKeyId: string): Promise<void> {
  await queueIdentityCommit(async () => {
    const result = await getLocalStorage<{ [EXPORT_KEY]?: unknown }>([EXPORT_KEY]);
    const stored = result[EXPORT_KEY];
    if (isDeviceKeyMaterial(stored) && stored.deviceKeyId === deviceKeyId) {
      await chrome.storage.local.remove(EXPORT_KEY);
    }
  });
}

async function loadExportKey(keyId: string): Promise<ExportKeyState | null> {
  const result = await getLocalStorage<{ [EXPORT_KEY]?: unknown }>([EXPORT_KEY]);
  const stored = result[EXPORT_KEY];
  if (!isDeviceKeyMaterial(stored) || (stored as Partial<ExportKeyState>).keyId !== keyId) return null;
  return { deviceKeyId: stored.deviceKeyId, ecPrivateJwk: stored.ecPrivateJwk, pqSeed: stored.pqSeed, keyId };
}

async function saveExportKey(state: ExportKeyState): Promise<void> {
  await chrome.storage.local.set({ [EXPORT_KEY]: state });
}

/** Whether key material from a file is whole: its keys sign, and its deviceKeyId matches them. */
async function isMatchingKeyMaterial(key: DeviceKeyMaterial): Promise<boolean> {
  try {
    const deviceKeyId = await deviceKeyIdOf(ecPublicJwkOf(key.ecPrivateJwk), pqPublicKeyOf(key.pqSeed));
    return deviceKeyId === key.deviceKeyId && (await isEcKeyPair(key.ecPrivateJwk));
  } catch {
    return false;
  }
}

function postIdentity(path: string, body: object): Promise<Response> {
  return fetch(`${UNISON_API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(IDENTITY_REQUEST_TIMEOUT_MS),
  });
}

/** A coarse "Browser on OS" label for the Devices list. Nothing more specific than the UA family. */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  let browser = "Chrome";
  if (ua.includes("Firefox/")) browser = "Firefox";
  else if (ua.includes("Edg/")) browser = "Edge";
  else if (ua.includes("OPR/")) browser = "Opera";
  else if ("brave" in navigator) browser = "Brave";

  let os: string | null = null;
  if (ua.includes("Windows")) os = "Windows";
  else if (ua.includes("CrOS")) os = "ChromeOS";
  else if (ua.includes("Android")) os = "Android";
  else if (/iPhone|iPad/.test(ua)) os = "iOS";
  else if (ua.includes("Mac OS X")) os = "macOS";
  else if (ua.includes("Linux")) os = "Linux";
  return os ? `${browser} on ${os}` : browser;
}

function boundDevice(state: DeviceKeyState | null, keyId: string): BoundDevice | null {
  return state?.keyId === keyId && state.bound ? state : null;
}

async function loadDeviceState(): Promise<DeviceKeyState | null> {
  const result = await getLocalStorage<{ [DEVICE_KEY]?: unknown }>([DEVICE_KEY]);
  const stored = result[DEVICE_KEY];
  if (!isDeviceKeyMaterial(stored)) return null;
  const candidate = stored as unknown as Record<string, unknown>;
  if (typeof candidate.keyId !== "string") return null;
  return {
    deviceKeyId: stored.deviceKeyId,
    ecPrivateJwk: stored.ecPrivateJwk,
    pqSeed: stored.pqSeed,
    keyId: candidate.keyId,
    bound: candidate.bound === true,
  };
}

async function saveDeviceState(state: DeviceKeyState): Promise<void> {
  await chrome.storage.local.set({ [DEVICE_KEY]: state });
}

async function loadHold(): Promise<MigrationHold | null> {
  const result = await getLocalStorage<{ [MIGRATION_HOLD_KEY]?: MigrationHold }>([MIGRATION_HOLD_KEY]);
  const hold = result[MIGRATION_HOLD_KEY];
  if (!hold || typeof hold.keyId !== "string" || typeof hold.failures !== "number") return null;
  return hold;
}

async function saveHold(hold: MigrationHold): Promise<void> {
  await chrome.storage.local.set({ [MIGRATION_HOLD_KEY]: hold });
}

// -- Devices ----------------------------------

export interface IdentityDevice {
  deviceKeyId: string;
  kind: "device" | "export";
  label: string | null;
  boundAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export interface DeviceList {
  devices: IdentityDevice[];
  /** This browser's bound device key, or null while it still signs with the original key. */
  currentDeviceKeyId: string | null;
}

/** Where this browser's device key stands, for the Identity tab. */
export type DeviceKeyStatus =
  | { state: "bound"; deviceKeyId: string }
  | { state: "pending" }
  | { state: "revoked" }
  | { state: "refused"; code: string };

/** The identity's device and export keys, as Unison lists them. */
export async function listDevices(): Promise<DeviceList> {
  const response = await fetchSigned("unison", `${UNISON_API_BASE_URL}/identity/devices`, {});
  if (!response.ok) throw new Error(`Listing devices failed (${(await errorCodeOf(response)) ?? response.status})`);
  const json: unknown = await response.json();
  const listed = (json as { data?: { devices?: unknown } } | null)?.data?.devices;
  const devices = Array.isArray(listed) ? listed.filter(isIdentityDevice) : [];
  const { keyId } = await getIdentity();
  return { devices, currentDeviceKeyId: boundDevice(await loadDeviceState(), keyId)?.deviceKeyId ?? null };
}

/**
 * Revokes another key of this identity. Unison only takes revocations signed by a bound device key,
 * so this refuses while the browser still signs with the original key. Resolves to Unison's error
 * code, or null on success.
 */
export async function revokeDevice(deviceKeyId: string): Promise<string | null> {
  const { keyId } = await getIdentity();
  if (!boundDevice(await loadDeviceState(), keyId)) return "DEVICE_UNKNOWN";
  const response = await fetchSigned("unison", `${UNISON_API_BASE_URL}/identity/devices/revoke`, {
    action: "revoke",
    target: deviceKeyId,
  });
  return response.ok ? null : ((await errorCodeOf(response)) ?? `HTTP_${response.status}`);
}

export async function getDeviceKeyStatus(): Promise<DeviceKeyStatus> {
  const { keyId } = await getIdentity();
  const device = boundDevice(await loadDeviceState(), keyId);
  if (device) return { state: "bound", deviceKeyId: device.deviceKeyId };
  const hold = await loadHold();
  if (hold?.keyId !== keyId) return { state: "pending" };
  if (hold.revoked) return { state: "revoked" };
  if (!hold.code || hold.code === "HTTP_404" || hold.code === "DEVICE_AUTH_UNAVAILABLE") return { state: "pending" };
  return { state: "refused", code: hold.code };
}

/** Calls `listener` whenever this browser's identity, device key or migration hold changes. */
export function onDeviceKeyStatusChanged(listener: () => void): () => void {
  const watched = [STORAGE_KEY, DEVICE_KEY, MIGRATION_HOLD_KEY];
  const handle = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area === "local" && watched.some(key => key in changes)) listener();
  };
  chrome.storage.onChanged.addListener(handle);
  return () => chrome.storage.onChanged.removeListener(handle);
}

function isIdentityDevice(value: unknown): value is IdentityDevice {
  if (!value || typeof value !== "object") return false;
  const device = value as Record<string, unknown>;
  const isTime = (field: unknown): boolean => field === null || typeof field === "number";
  return (
    typeof device.deviceKeyId === "string" &&
    (device.kind === "device" || device.kind === "export") &&
    (device.label === null || typeof device.label === "string") &&
    typeof device.boundAt === "number" &&
    isTime(device.lastUsedAt) &&
    isTime(device.revokedAt)
  );
}

// -- Private Helpers --------------------------

async function generateKeyIdentity(): Promise<KeyIdentity> {
  const keyPair = await crypto.subtle.generateKey(ECDSA_PARAMS, true, ["sign", "verify"]);

  const publicKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);

  const keyId = await hashPublicKey(publicKeyJwk);

  return {
    keyId,
    publicKey: publicKeyJwk,
    privateKey: privateKeyJwk,
    createdAt: Date.now(),
  };
}

async function hashPublicKey(jwk: JsonWebKey): Promise<string> {
  // Normalize: only include fields that define the EC key identity
  // This ensures the same key produces the same hash regardless of optional fields
  const normalized = {
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  };
  const canonical = canonicalJson(normalized);
  const buffer = new TextEncoder().encode(canonical);
  const hashBuffer = await crypto.subtle.digest(HASH_ALGORITHM, buffer);
  return bufferToHex(hashBuffer);
}

export function generatePetName(keyId: string): string {
  const adjIndex = parseInt(keyId.slice(0, 2), 16) % IDENTITY_ADJECTIVES.length;
  const nounIndex = parseInt(keyId.slice(2, 4), 16) % IDENTITY_NOUNS.length;
  const actionIndex = parseInt(keyId.slice(4, 6), 16) % IDENTITY_ACTIONS.length;
  return `${IDENTITY_ADJECTIVES[adjIndex]}${IDENTITY_NOUNS[nounIndex]}${IDENTITY_ACTIONS[actionIndex]}`;
}

async function loadFromStorage(): Promise<KeyIdentity | null> {
  const result = await getLocalStorage<{ [STORAGE_KEY]?: KeyIdentity }>([STORAGE_KEY]);
  const stored = result[STORAGE_KEY];

  if (stored && isValidKeyIdentity(stored)) {
    return stored;
  }

  return null;
}

async function saveToStorage(identity: KeyIdentity): Promise<void> {
  lastWrittenKeyId = identity.keyId;
  await chrome.storage.local.set({ [STORAGE_KEY]: identity });
}

function isValidPublicJwk(obj: unknown): obj is JsonWebKey {
  if (!obj || typeof obj !== "object") return false;
  const jwk = obj as Record<string, unknown>;
  return jwk.kty === "EC" && jwk.crv === "P-256" && typeof jwk.x === "string" && typeof jwk.y === "string";
}

function isValidPrivateJwk(obj: unknown): obj is JsonWebKey {
  if (!isValidPublicJwk(obj)) return false;
  const jwk = obj as Record<string, unknown>;
  return typeof jwk.d === "string";
}

function isValidKeyIdentity(obj: unknown): obj is KeyIdentity {
  if (!obj || typeof obj !== "object") return false;

  const candidate = obj as Record<string, unknown>;

  return (
    typeof candidate.keyId === "string" &&
    candidate.keyId.length === 64 &&
    (candidate.displayName === undefined || typeof candidate.displayName === "string") &&
    typeof candidate.createdAt === "number" &&
    isValidPublicJwk(candidate.publicKey) &&
    isValidPrivateJwk(candidate.privateKey)
  );
}

function isValidIdentityExport(obj: unknown): obj is IdentityExport {
  if (!obj || typeof obj !== "object") return false;

  const candidate = obj as Record<string, unknown>;

  return (
    candidate.version === 1 &&
    typeof candidate.keyId === "string" &&
    candidate.keyId.length === 64 &&
    (candidate.displayName === undefined || typeof candidate.displayName === "string") &&
    typeof candidate.exportedAt === "number" &&
    isValidPublicJwk(candidate.publicKey) &&
    isValidPrivateJwk(candidate.privateKey) &&
    (candidate.exportKey === undefined || isDeviceKeyMaterial(candidate.exportKey))
  );
}
