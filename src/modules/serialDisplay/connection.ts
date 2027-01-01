import { SERIAL_DISPLAY_DEFAULTS } from "@modules/serialDisplay/defaults";
import { BYE_LINE, type DeviceCommand, encodeHello, parseDeviceLine } from "@modules/serialDisplay/protocol";
import { openSerialLink, type PortLike, type SerialLink } from "@modules/serialDisplay/serialLink";
import {
  type DeviceInfo,
  HELLO_INTERVAL_MS,
  receiveMessage,
  repeatHello,
  type SessionAction,
  type SessionState,
  startSession,
} from "@modules/serialDisplay/session";
import { createWriteQueue, type WriteQueue } from "@modules/serialDisplay/writeQueue";

const APP_NAME = "better-lyrics";
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30000;

export type ConnectionPhase = "idle" | "connecting" | "connected";

/** A port whose permission can be given back, as a Web Serial port's can. */
interface GrantedPort extends PortLike {
  forget?(): Promise<void>;
}

/** Where ports come from. `navigator.serial` is one. */
interface PortSource {
  /** The ports the user granted before, which open without asking. */
  getPorts(): Promise<GrantedPort[]>;
  /** Asks the user to pick a port. Only works from a click. */
  requestPort(): Promise<GrantedPort>;
  addEventListener(
    type: "connect" | "disconnect",
    listener: (event: Event) => void,
    options?: { signal?: AbortSignal }
  ): void;
}

/**
 * Everything the connection takes from its surroundings. Nothing here is read until it is needed,
 * so creating a connection touches nothing, and outside a browser a stand-in will do.
 */
export interface ConnectionEnvironment {
  ports(): PortSource;
  /** The sender version announced in `hello`. */
  version(): string;
  log(message: string): void;
  fail(message: string): void;
}

/** What the connection asks of whoever knows what is playing. None of these may assume a port. */
export interface ConnectionHandlers {
  /** A device acknowledged the session: queue the snapshot it asked for. */
  ready(device: DeviceInfo): void;
  /** The session is over or starting again: nothing queued or sent before counts any more. */
  ended(): void;
  ping(): void;
  command(command: DeviceCommand): void;
  /** The `state` message for this very moment, or null when no track is loaded. */
  state(): string | null;
  /** The phase or the device changed. */
  changed(): void;
}

export interface Connection {
  readonly queue: WriteQueue;
  /** Writes what the queue holds. Call after queueing. */
  flush(): void;
  phase(): ConnectionPhase;
  device(): DeviceInfo | null;
  /** Switched on, the connection reopens a port the user picked before and keeps it open. */
  setActive(active: boolean): void;
  setBaudRate(baudRate: number): void;
  /** Asks the user which port to use. Only works from a click. */
  choose(): void;
  /** Says goodbye, closes the port and gives its permission back, so it stays closed. */
  disconnect(): void;
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function newSession(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

/**
 * Owns the serial port: opening it, greeting the device, writing the queue in order and reopening
 * the port when it drops. It carries messages and knows nothing of the player.
 */
export function createConnection(handlers: ConnectionHandlers, environment: ConnectionEnvironment): Connection {
  const queue = createWriteQueue();
  let baudRate = SERIAL_DISPLAY_DEFAULTS.serialDisplayBaudRate;
  let active = false;
  /** The port in use, being opened, or waiting for another try. */
  let port: GrantedPort | null = null;
  let link: SerialLink | null = null;
  let opening = false;
  let session: SessionState | null = null;
  let pumping: SerialLink | null = null;
  let events: AbortController | null = null;
  let helloTimer: ReturnType<typeof setInterval> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = RETRY_MIN_MS;
  let lastFailure = "";
  let lastPhase: ConnectionPhase = "idle";

  // A port that another tab holds fails the same way on every retry. Once is enough in the log.
  function report(what: string, error: unknown): void {
    const message = `Serial display: ${what}: ${describe(error)}`;
    if (message === lastFailure) return;
    lastFailure = message;
    environment.fail(message);
  }

  function guard<T>(what: string, run: () => T): T | null {
    try {
      return run();
    } catch (error) {
      report(what, error);
      return null;
    }
  }

  // Nothing here is awaited by a caller, so nothing may be left to reject on its own.
  function detach(work: Promise<unknown>): void {
    work.catch(error => report("unexpected failure", error));
  }

  function phase(): ConnectionPhase {
    if (session?.device) return "connected";
    return port || opening ? "connecting" : "idle";
  }

  function notify(): void {
    const next = phase();
    if (next === lastPhase) return;
    lastPhase = next;
    guard("could not update the control", handlers.changed);
  }

  // -- Writing --------------------------

  async function pump(): Promise<void> {
    const out = link;
    if (!out || pumping === out) return;
    pumping = out;
    clearTimeout(waitTimer);
    try {
      while (link === out) {
        const step = queue.next(Date.now());
        if (!step) break;
        if (step.kind === "wait") {
          waitTimer = setTimeout(flush, Math.max(1, step.ms));
          break;
        }
        const line = step.kind === "state" ? guard("could not read the player", handlers.state) : step.line;
        // Waiting for each write is the protocol's flow control: a slow device slows the host down.
        if (line !== null) await out.write(line);
      }
    } catch (error) {
      if (link === out) {
        report("could not write", error);
        lost();
      }
    } finally {
      if (pumping === out) pumping = null;
    }
  }

  function flush(): void {
    detach(pump());
  }

  // -- Session --------------------------

  function apply(step: { readonly state: SessionState; readonly actions: readonly SessionAction[] }): void {
    session = step.state;
    for (const action of step.actions) {
      if (action.type === "hello") {
        // Nothing queued for an earlier session may follow the hello of a new one.
        queue.clear();
        guard("could not reset", handlers.ended);
        const version = guard("could not read the version", environment.version) ?? "";
        queue.pushControl(encodeHello(APP_NAME, version, action.session));
      } else if (action.type === "ready") {
        retryDelay = RETRY_MIN_MS;
        lastFailure = "";
        const { name, firmware } = action.device;
        environment.log(`Serial display: connected to ${[name || "a display", firmware].filter(Boolean).join(", ")}`);
        guard("could not send the snapshot", () => handlers.ready(action.device));
        guard("could not update the control", handlers.changed);
      } else if (action.type === "ping") {
        guard("could not answer a ping", handlers.ping);
      } else {
        guard("could not run a command", () => handlers.command(action.command));
      }
    }
    notify();
    flush();
  }

  function handleLine(line: string): void {
    if (!session) return;
    const now = Date.now();
    const message = parseDeviceLine(line);
    apply(message ? receiveMessage(session, message, now, newSession) : repeatHello(session, now));
  }

  // -- Port --------------------------

  function drop(farewell?: string): Promise<void> {
    const closing = link;
    const hadSession = session !== null;
    link = null;
    session = null;
    clearInterval(helloTimer);
    clearTimeout(waitTimer);
    queue.clear();
    if (hadSession) guard("could not reset", handlers.ended);
    return closing ? closing.close(farewell) : Promise.resolve();
  }

  function scheduleRetry(): void {
    if (!active || !port || retryTimer !== undefined) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      detach(resume());
    }, retryDelay);
    retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
  }

  function lost(): void {
    environment.log("Serial display: connection lost");
    detach(drop());
    scheduleRetry();
    notify();
  }

  async function open(next: GrantedPort): Promise<void> {
    if (opening || link) return;
    opening = true;
    port = next;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    notify();

    let opened: SerialLink | null = null;
    try {
      opened = await openSerialLink(next, baudRate, handleLine, report);
    } catch (error) {
      report("could not open the port", error);
    }
    opening = false;

    if (!opened) {
      scheduleRetry();
    } else if (!active || port !== next) {
      // Switched off or disconnected while the port was opening.
      detach(opened.close());
    } else {
      const live = opened;
      link = live;
      helloTimer = setInterval(() => {
        if (session) apply(repeatHello(session, Date.now()));
      }, HELLO_INTERVAL_MS);
      apply(startSession(newSession(), Date.now()));
      detach(
        live.ended.then(() => {
          if (link === live) lost();
        })
      );
    }
    notify();
  }

  // Reopens a port the user granted earlier. Needs no click, so it runs on load, on a retry and when a device is plugged in.
  async function resume(): Promise<void> {
    if (!active || link || opening) return;
    let ports: GrantedPort[];
    try {
      ports = await environment.ports().getPorts();
    } catch (error) {
      report("could not list the granted ports", error);
      return;
    }
    if (!active || link || opening) return;
    const next = port && ports.includes(port) ? port : ports[0];
    if (!next) {
      // Nothing granted, or unplugged: the connect event brings it back.
      port = null;
      notify();
      return;
    }
    await open(next);
  }

  async function choose(): Promise<void> {
    let chosen: GrantedPort;
    try {
      chosen = await environment.ports().requestPort();
    } catch (error) {
      // NotFoundError is the user closing the chooser.
      if (!(error instanceof Error && error.name === "NotFoundError")) report("could not ask for a port", error);
      return;
    }
    retryDelay = RETRY_MIN_MS;
    await open(chosen);
  }

  async function close(forget: boolean): Promise<void> {
    const leaving = port;
    port = null;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    const closed = drop(BYE_LINE);
    notify();
    await closed;
    if (!forget || !leaving?.forget) return;
    try {
      await leaving.forget();
    } catch (error) {
      report("could not give the port back", error);
    }
  }

  function listen(): void {
    events = new AbortController();
    const source = environment.ports();
    source.addEventListener(
      "connect",
      () => {
        retryDelay = RETRY_MIN_MS;
        detach(resume());
      },
      { signal: events.signal }
    );
    source.addEventListener(
      "disconnect",
      event => {
        if (link && event.target === port) lost();
      },
      { signal: events.signal }
    );
  }

  return {
    queue,
    flush,
    phase,
    device: () => session?.device ?? null,
    setActive(next) {
      if (next === active) return;
      active = next;
      events?.abort();
      events = null;
      if (next) {
        guard("could not watch for devices", listen);
        detach(resume());
      } else {
        detach(close(false));
      }
    },
    setBaudRate(next) {
      if (next === baudRate) return;
      baudRate = next;
      const reopen = port;
      if (!link || !reopen) return;
      detach(
        drop(BYE_LINE).then(() => {
          if (active && port === reopen) return open(reopen);
        })
      );
      notify();
    },
    choose: () => detach(choose()),
    disconnect: () => detach(close(true)),
  };
}
