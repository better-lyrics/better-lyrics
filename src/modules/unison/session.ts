import { UNISON_API_BASE_URL } from "@constants";
import { getIdentity, signPayload } from "@core/keyIdentity";
import { warnUnison } from "@core/logger";
import { getLocalStorage } from "@core/storage";
import { UnisonErrorCode } from "./errorCodes";

// A Unison session proves the listener holds their key, so Unison's reads can return their own votes.
// The bare key id is public (Unison publishes it), so Unison only uses it to pick what is served.
// The token lives in extension storage and is never logged.

// -- Types ------------------------------------

interface StoredSession {
  token: string;
  keyId: string;
  obtainedAt: number;
  /** When to start asking for a new token; the old one keeps being sent until then. */
  refreshAt: number;
  /** Past this, the token is not sent at all. */
  expiresAt: number;
}

interface SessionBackoff {
  keyId: string;
  until: number;
  step: number;
}

interface SessionState {
  session?: StoredSession;
  backoff?: SessionBackoff;
}

type SessionOutcome =
  | { kind: "ok"; token: string; keyId: string; expiresAtSec: number }
  | { kind: "unregistered" }
  | { kind: "failed"; status: number };

// -- Constants --------------------------------

const STORAGE_KEY = "unisonSession";
const REQUEST_TIMEOUT_MS = 10_000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Unison's sessions last 30 days; a token is replaced once it has this long left. */
const REFRESH_LEAD_MS = 3 * DAY_MS;
/** Bounds on a token's lifetime as this device's clock sees it, so a wrong clock cannot cause a request per song. */
const MIN_LIFETIME_MS = HOUR_MS;
const MAX_LIFETIME_MS = 30 * DAY_MS;
const BACKOFF_FIRST_MS = 5 * 60 * 1000;
const BACKOFF_MAX_MS = 12 * HOUR_MS;
/** A key Unison has never seen has no votes to read; ask again after this, or as soon as it votes. */
const UNREGISTERED_RECHECK_MS = 12 * HOUR_MS;

// -- Timing -----------------------------------

/** Which token to send now, and whether to ask Unison for a new one. */
function planSession(state: SessionState, keyId: string, now: number): { token: string | null; refresh: boolean } {
  const session = state.session?.keyId === keyId && now < state.session.expiresAt ? state.session : null;
  const due = !session || now >= session.refreshAt;
  const blocked = state.backoff?.keyId === keyId && now < state.backoff.until;
  return { token: session?.token ?? null, refresh: due && !blocked };
}

/** A session from Unison's answer, timed by this device's clock. `expiresAtSec` is Unison's, in seconds. */
function storedSession(token: string, keyId: string, expiresAtSec: number, now: number): StoredSession {
  const lifetime = Math.min(MAX_LIFETIME_MS, Math.max(MIN_LIFETIME_MS, expiresAtSec * 1000 - now));
  const lead = Math.min(REFRESH_LEAD_MS, lifetime / 2);
  return { token, keyId, obtainedAt: now, refreshAt: now + lifetime - lead, expiresAt: now + lifetime };
}

/** The backoff after a failed attempt for `keyId`, doubling from the previous one for the same key. */
function nextBackoff(previous: SessionBackoff | undefined, keyId: string, now: number): SessionBackoff {
  const step = previous?.keyId === keyId ? previous.step + 1 : 0;
  return { keyId, step, until: now + Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** step) };
}

// -- Storage ----------------------------------

async function readState(): Promise<SessionState> {
  const stored = (await getLocalStorage<{ [STORAGE_KEY]?: SessionState }>([STORAGE_KEY]))[STORAGE_KEY];
  return stored && typeof stored === "object" ? stored : {};
}

async function writeState(state: SessionState): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

// -- Unison -----------------------------------

async function errorCode(response: Response): Promise<string | null> {
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === "string" ? body.code : null;
}

/**
 * Signs Unison's challenge for the origin this context's requests carry: the page's for a content
 * script (MV3 content scripts fetch as the page in Chrome and Firefox), the extension's for its own pages.
 * The public key is left out, so a key Unison has never seen is not registered just by listening.
 */
async function requestSession(): Promise<SessionOutcome> {
  const challenge = await fetch(`${UNISON_API_BASE_URL}/auth/challenge`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!challenge.ok) return { kind: "failed", status: challenge.status };
  const nonce = ((await challenge.json()) as { data?: { nonce?: unknown } }).data?.nonce;
  if (typeof nonce !== "string") return { kind: "failed", status: challenge.status };

  const signed = await signPayload({ origin: globalThis.location.origin }, { nonce });
  const response = await fetch(`${UNISON_API_BASE_URL}/auth/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload: signed.payload, signature: signed.signature }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 400 && (await errorCode(response)) === UnisonErrorCode.PUBLIC_KEY_REQUIRED) {
    return { kind: "unregistered" };
  }
  if (!response.ok) return { kind: "failed", status: response.status };
  const data = ((await response.json()) as { data?: { sessionToken?: unknown; expiresAt?: unknown } }).data;
  if (typeof data?.sessionToken !== "string" || typeof data.expiresAt !== "number") {
    return { kind: "failed", status: response.status };
  }
  return { kind: "ok", token: data.sessionToken, keyId: signed.payload.keyId, expiresAtSec: data.expiresAt };
}

async function resolveSession(): Promise<string | null> {
  const keyId = await getIdentity().then(
    identity => identity.keyId,
    () => null
  );
  if (!keyId) return null;
  const state = await readState();
  const plan = planSession(state, keyId, Date.now());
  if (!plan.refresh) return plan.token;

  const outcome = await requestSession().catch((err): SessionOutcome => {
    warnUnison("session request failed", err instanceof Error ? err.message : err);
    return { kind: "failed", status: 0 };
  });
  const now = Date.now();
  // Re-read, so a session another context stored meanwhile is not thrown away.
  const latest = await readState();
  if (outcome.kind === "ok") {
    await writeState({ session: storedSession(outcome.token, outcome.keyId, outcome.expiresAtSec, now) });
    return outcome.keyId === keyId ? outcome.token : null;
  }
  if (outcome.kind === "unregistered") {
    await writeState({ backoff: { keyId, step: 0, until: now + UNREGISTERED_RECHECK_MS } });
    return null;
  }
  const backoff = nextBackoff(latest.backoff, keyId, now);
  warnUnison(`session unavailable (${outcome.status}); retrying in ${Math.round((backoff.until - now) / 60000)} min`);
  await writeState({ ...latest, backoff });
  return planSession(latest, keyId, now).token;
}

// -- Public API -------------------------------

let pending: Promise<string | null> | null = null;

/** The listener's Unison session token, or null when there is none to send. Concurrent calls share one lookup. */
export function getUnisonSession(): Promise<string | null> {
  pending ??= resolveSession()
    .catch(err => {
      warnUnison("session lookup failed", err instanceof Error ? err.message : err);
      return null;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/**
 * Forgets a token Unison refused. A token refused right after it was issued means something is broken,
 * so that also starts the backoff instead of asking for a new one on every song.
 */
async function dropSession(refused: string): Promise<void> {
  const state = await readState();
  if (state.session?.token !== refused) return;
  const now = Date.now();
  const brokenOnArrival = now - state.session.obtainedAt < MIN_LIFETIME_MS;
  const backoff = brokenOnArrival ? nextBackoff(state.backoff, state.session.keyId, now) : state.backoff;
  await writeState(backoff ? { backoff } : {});
}

async function renewSession(refused: string): Promise<string | null> {
  await dropSession(refused);
  const next = await getUnisonSession();
  // A lookup that started before the drop can still hand back the refused token.
  return next === refused ? getUnisonSession() : next;
}

/** Lets a key that just registered with Unison (by voting) get a session without waiting out the recheck. */
export async function noteUnisonKeyRegistered(): Promise<void> {
  try {
    const state = await readState();
    if (state.backoff) await writeState({ session: state.session });
  } catch (err) {
    warnUnison("could not clear the session backoff", err);
  }
}

async function listenerHeaders(init: RequestInit, token: string | null): Promise<Headers> {
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
    return headers;
  }
  const keyId = await getIdentity().then(
    identity => identity.keyId,
    () => null
  );
  if (keyId) headers.set("x-key-id", keyId);
  return headers;
}

/**
 * A Unison read made as the listener: with their session when there is one, else with the bare key id,
 * which Unison only uses to pick what is served (their own lyric, the exploration bucket). A 401 for
 * the session gets one new token and one retry; after that the read goes without a session.
 */
export async function fetchAsListener(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getUnisonSession();
  const response = await fetch(url, { ...init, headers: await listenerHeaders(init, token) });
  if (response.status !== 401 || !token) return response;

  const renewed = await renewSession(token);
  const retry = await fetch(url, { ...init, headers: await listenerHeaders(init, renewed) });
  if (retry.status !== 401 || !renewed) return retry;
  await dropSession(renewed);
  return fetch(url, { ...init, headers: await listenerHeaders(init, null) });
}
