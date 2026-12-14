import { UNISON_API_BASE_URL } from "@constants";
import { signHybrid, type DeviceKeyMaterial } from "@core/identityV2";

export type TokenKind = "accessToken" | "storeToken" | "lyricsToken";
type Device = DeviceKeyMaterial & { keyId: string };
interface DeviceSession {
  keyId: string;
  deviceKeyId: string;
  accessToken: string;
  storeToken: string | null;
  lyricsToken: string;
  refreshToken: string;
  expiresAt: number;
}

const SESSION_KEY = "identitySession";
const pending = new Map<string, Promise<DeviceSession | null>>();

function containsToken(session: DeviceSession, token: string | undefined): boolean {
  return !!token && [session.accessToken, session.storeToken, session.lyricsToken].includes(token);
}

function request(path: string, body?: object): Promise<Response> {
  return fetch(UNISON_API_BASE_URL + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
}

async function openSession(
  device: Device,
  refused: string | undefined,
  recover: (code: string) => Promise<boolean>
): Promise<DeviceSession | null> {
  const stored = (await chrome.storage.session.get(SESSION_KEY))[SESSION_KEY] as DeviceSession | undefined;
  const current = stored?.deviceKeyId === device.deviceKeyId && stored.keyId === device.keyId ? stored : null;
  let response: Response | undefined;
  if (current) {
    if (current.expiresAt * 1000 > Date.now() + 60_000 && !containsToken(current, refused)) return current;
    response = await request("/auth/refresh", { refreshToken: current.refreshToken });
    if (!response.ok && response.status !== 401) return null;
  }
  let retried = false;
  while (!response?.ok) {
    const challenge = await request("/auth/challenge");
    if (!challenge.ok) return null;
    const nonce = (await challenge.json())?.data?.nonce;
    if (typeof nonce !== "string" || !nonce) return null;
    const payload = {
      v: 2,
      aud: "unison",
      route: "POST /auth/device",
      timestamp: Date.now(),
      keyId: device.keyId,
      deviceKeyId: device.deviceKeyId,
      nonce,
    };
    response = await request("/auth/device", { payload, ...(await signHybrid(payload, device)) });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const code = error?.code;
      if (typeof code !== "string" || (retried && code === "DEVICE_UNKNOWN")) return null;
      // Retry with a fresh challenge inside the shared login, before any caller sends its action.
      if (!(await recover(code)) || retried) return null;
      retried = true;
    }
  }
  const session: DeviceSession | undefined = (await response.json())?.data;
  if (
    !session ||
    session.keyId !== device.keyId ||
    session.deviceKeyId !== device.deviceKeyId ||
    !session.accessToken ||
    !session.refreshToken ||
    !session.lyricsToken ||
    !Number.isFinite(session.expiresAt)
  )
    return null;
  await chrome.storage.session.set({ [SESSION_KEY]: session });
  return session;
}

// Only the background spends a refresh token. Concurrent callers share the rotation.
export async function deviceToken(
  device: Device,
  kind: TokenKind,
  refused: string | undefined,
  recover: (code: string) => Promise<boolean>
): Promise<string | null> {
  const id = device.deviceKeyId;
  // Listening can reuse or refresh a session, but only an explicit action starts one.
  if (kind === "lyricsToken" && !pending.has(id)) {
    const stored = (await chrome.storage.session.get(SESSION_KEY))[SESSION_KEY] as DeviceSession | undefined;
    if (stored?.deviceKeyId !== id || stored.keyId !== device.keyId) return null;
  }
  function sharedSession(): Promise<DeviceSession | null> {
    let opening = pending.get(id);
    if (!opening) {
      opening = openSession(device, refused, recover).finally(() => pending.delete(id));
      pending.set(id, opening);
    }
    return opening;
  }

  const joined = pending.has(id);
  let session = await sharedSession();
  // A lookup already in flight may have reused the token this caller just had rejected.
  if (joined && session && containsToken(session, refused)) session = await sharedSession();
  if (!session || session.keyId !== device.keyId || containsToken(session, refused)) return null;
  switch (kind) {
    case "lyricsToken":
      return session.lyricsToken;
    case "storeToken":
      return session.storeToken;
    case "accessToken":
      return session.accessToken;
    default:
      return null;
  }
}
