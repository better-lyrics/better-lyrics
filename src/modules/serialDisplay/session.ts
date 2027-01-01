import type { DeviceCommand, DeviceMessage, DeviceWant } from "@modules/serialDisplay/protocol";

/** How long the host waits for a device's `hello` before repeating its own. */
export const HELLO_INTERVAL_MS = 2000;
/** A timer that fires a little early still counts as due. */
const HELLO_SLACK_MS = 200;

export interface DeviceInfo {
  readonly name: string;
  readonly firmware: string;
  readonly want: DeviceWant;
}

/**
 * Where the handshake stands. `session` is the id of the attempt in progress and `device` whoever
 * acknowledged it: until then the host only says hello, and nothing the device asks for counts.
 */
export interface SessionState {
  readonly session: string;
  readonly device: DeviceInfo | null;
  readonly helloAt: number;
}

export type SessionAction =
  | { readonly type: "hello"; readonly session: string }
  | { readonly type: "ready"; readonly device: DeviceInfo }
  | { readonly type: "ping" }
  | { readonly type: "command"; readonly command: DeviceCommand };

interface SessionStep {
  readonly state: SessionState;
  readonly actions: readonly SessionAction[];
}

/** A new attempt under a new id: the port opened, or the device said it knows nothing. */
export function startSession(session: string, now: number): SessionStep {
  return { state: { session, device: null, helloAt: now }, actions: [{ type: "hello", session }] };
}

/**
 * Repeats the hello while nobody has answered it. Run from a timer and again whenever anything
 * arrives, so a tab whose timers are throttled still greets a device that is talking to it.
 */
export function repeatHello(state: SessionState, now: number): SessionStep {
  if (state.device || now - state.helloAt < HELLO_INTERVAL_MS - HELLO_SLACK_MS) return { state, actions: [] };
  return { state: { ...state, helloAt: now }, actions: [{ type: "hello", session: state.session }] };
}

/** What one message from the device does to the session, and what the host does in answer. */
export function receiveMessage(
  state: SessionState,
  message: DeviceMessage,
  now: number,
  newSession: () => string
): SessionStep {
  if (message.type === "hello") {
    if (message.session === null) return startSession(newSession(), now);
    // Left in a buffer by an earlier attempt, perhaps an earlier page.
    if (message.session !== state.session) return repeatHello(state, now);
    const device: DeviceInfo = { name: message.device, firmware: message.firmware, want: message.want };
    // The device answers every repeat of a hello, so the same answer can come twice.
    if (JSON.stringify(device) === JSON.stringify(state.device)) return { state, actions: [] };
    return { state: { ...state, device }, actions: [{ type: "ready", device }] };
  }
  // A button press can sit in a serial buffer for an hour. It must not pause the music now.
  if (!state.device) return repeatHello(state, now);
  return {
    state,
    actions: [message.type === "ping" ? { type: "ping" } : { type: "command", command: message.command }],
  };
}
