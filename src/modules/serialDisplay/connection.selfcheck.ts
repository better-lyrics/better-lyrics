import { strict as assert } from "node:assert";
import { type ConnectionHandlers, createConnection } from "@modules/serialDisplay/connection";
import { type DeviceCommand, encodeState, encodeTrack } from "@modules/serialDisplay/protocol";
import type { PortLike } from "@modules/serialDisplay/serialLink";
import type { DeviceInfo } from "@modules/serialDisplay/session";

// A stand-in for a serial port: two pipes, with the test playing the device at the far end.
function createDevice() {
  const toDevice = new TransformStream<Uint8Array, Uint8Array>();
  const toHost = new TransformStream<Uint8Array, Uint8Array>();
  const reader = toDevice.readable.getReader();
  const writer = toHost.writable.getWriter();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffered = "";
  let opens = 0;
  let closes = 0;

  const port: PortLike & { readable: PortLike["readable"]; writable: PortLike["writable"] } = {
    readable: null,
    writable: null,
    async open({ baudRate }) {
      assert.equal(baudRate, 57600, "the port opens at the configured speed");
      opens++;
      port.readable = toHost.readable;
      port.writable = toDevice.writable;
    },
    async close() {
      closes++;
      port.readable = null;
      port.writable = null;
    },
  };

  /** The next message the host wrote, or null once it closed its side. */
  async function receive(): Promise<Record<string, unknown> | null> {
    while (!buffered.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffered += decoder.decode(value, { stream: true });
    }
    const end = buffered.indexOf("\n");
    const line = buffered.slice(0, end);
    buffered = buffered.slice(end + 1);
    return JSON.parse(line);
  }

  return {
    port,
    receive,
    send: (text: string) => writer.write(encoder.encode(text)),
    opens: () => opens,
    closes: () => closes,
  };
}

const device = createDevice();
const calls: string[] = [];
const commands: DeviceCommand[] = [];
let ready: DeviceInfo | null = null;
let position = 1000;

const handlers: ConnectionHandlers = {
  ready(info) {
    ready = info;
    calls.push("ready");
    connection.queue.setTrack("vid", encodeTrack({ id: "vid", title: "Song", artist: "Singer", durationMs: 200000 }));
    connection.queue.requestState();
    connection.queue.setLyrics("vid", ['{"type":"lyrics","id":"vid","status":"loading","sync":"none","count":0}']);
  },
  ended: () => calls.push("ended"),
  ping() {
    calls.push("ping");
    connection.queue.requestState(true);
  },
  command(command) {
    commands.push(command);
  },
  state: () => encodeState({ id: "vid", playing: true, positionMs: position++, rate: 1, volume: 70, muted: false }),
  changed: () => calls.push(`phase:${connection.phase()}`),
};

const failures: string[] = [];
const connection = createConnection(handlers, {
  ports: () => ({
    getPorts: async () => [device.port],
    requestPort: async () => device.port,
    addEventListener() {},
  }),
  version: () => "9.9.9",
  log() {},
  fail: message => failures.push(message),
});

assert.equal(connection.phase(), "idle");
connection.setBaudRate(57600);
connection.setActive(true);

// -- Greeting --------------------------
const hello = await device.receive();
assert.deepEqual(
  { ...hello, session: "" },
  { type: "hello", protocol: 1, app: "better-lyrics", version: "9.9.9", session: "" },
  "the host greets first"
);
const session = hello?.session;
assert.ok(typeof session === "string" && session.length >= 8, "the session id is a random string");
assert.equal(connection.phase(), "connecting");
assert.equal(connection.device(), null);

// Noise, a stale answer and an old button press are all ignored until the session is acknowledged.
await device.send('boot: ok\r\n\n{"type":"hel');
await device.send('lo","session":"stale","device":"Old"}\n');
await device.send('{"type":"command","action":"pause"}\n{"type":"ping"}\n');
await device.send(`{"type":"hello","protocol":1,"device":"Bench","session":"${session}","want":{"lyrics":"words"}}\n`);

// -- Snapshot, in order of priority --------------------------
assert.equal((await device.receive())?.type, "track", "the snapshot starts with the track");
assert.equal((await device.receive())?.type, "state");
assert.equal((await device.receive())?.type, "lyrics");
assert.equal(commands.length, 0, "a command from before the acknowledgement is dropped");
assert.ok(!calls.includes("ping"), "so is a ping");
assert.equal(connection.phase(), "connected");
assert.equal(connection.device()?.name, "Bench");
assert.equal((ready as DeviceInfo | null)?.want.lyrics, "words");
assert.equal((ready as DeviceInfo | null)?.want.artwork, null, "what the device leaves out takes the default");

// The device answers every repeat of a hello. The second answer changes nothing.
const readyCalls = calls.filter(call => call === "ready").length;
await device.send(`{"type":"hello","protocol":1,"device":"Bench","session":"${session}","want":{"lyrics":"words"}}\n`);

// -- Ping and commands --------------------------
await device.send('{"type":"ping"}\n');
const pinged = await device.receive();
assert.equal(pinged?.type, "state", "a ping is answered with the state");
assert.equal(
  calls.filter(call => call === "ready").length,
  readyCalls,
  "a repeated acknowledgement is not a new session"
);

await device.send('{"type":"command","action":"volume","delta":-4}\n{"type":"command","action":"dance"}\n');
await device.send('{"type":"ping"}\n');
assert.equal((await device.receive())?.type, "state");
assert.deepEqual(commands, [{ action: "volume", delta: -4 }], "known commands reach the player, unknown ones do not");

// -- The device restarts --------------------------
connection.queue.setLyrics("vid", ['{"type":"lyrics","id":"vid","status":"none","sync":"none","count":0}']);
await device.send('{"type":"hello","protocol":1,"device":"Bench"}\n');
const again = await device.receive();
assert.equal(again?.type, "hello", "an unsolicited hello starts the handshake over");
assert.notEqual(again?.session, session, "under a new session id");
assert.equal(connection.phase(), "connecting");
assert.equal(calls.filter(call => call === "ended").length >= 2, true, "and what was sent before no longer counts");

await device.send(`{"type":"hello","device":"Bench","session":"${session}"}\n`);
await device.send(`{"type":"hello","device":"Bench","session":"${again?.session}","want":{"lyrics":"none"}}\n`);
assert.equal((await device.receive())?.type, "track", "the old lyrics were dropped and a full snapshot follows");
assert.equal((await device.receive())?.type, "state");
assert.equal((await device.receive())?.type, "lyrics");
assert.equal((ready as DeviceInfo | null)?.want.lyrics, "none");

// -- Leaving on purpose --------------------------
connection.disconnect();
assert.equal((await device.receive())?.type, "bye", "the host says goodbye");
assert.equal(await device.receive(), null, "and closes its side");
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(device.opens(), 1);
assert.equal(device.closes(), 1);
assert.equal(connection.phase(), "idle");
assert.deepEqual(failures, [], "nothing went wrong on the way");

connection.setActive(false);
console.log("serial display connection selfcheck passed");
