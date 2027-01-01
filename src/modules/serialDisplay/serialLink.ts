import { createLineSplitter, MAX_INCOMING_LINE_LENGTH } from "@modules/serialDisplay/protocol";

/** A stream that keeps failing without delivering anything is given up on rather than re-read forever. */
const READ_FAILURE_LIMIT = 8;
/** How long a farewell may take to reach a device that has stopped reading. */
const FAREWELL_TIMEOUT_MS = 1000;
/** Web Serial's default of 255 bytes would hand a lyric line or an artwork chunk over in slivers. */
const BUFFER_BYTES = 16 * 1024;

/**
 * As much of a Web Serial `SerialPort` as the link uses. Anything with these four members will do,
 * which is what lets the layers above run against a stand-in port outside a browser.
 */
export interface PortLike {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number; bufferSize?: number }): Promise<void>;
  close(): Promise<void>;
}

/**
 * An open serial port as the protocol needs it: lines in, lines out. It knows nothing of what the
 * lines say.
 */
export interface SerialLink {
  /** Resolves once the port has accepted the line, which is what lets a slow device hold the host back. */
  write(line: string): Promise<void>;
  /** Closes the port, after writing `farewell` when given. Safe to call twice. Never rejects. */
  close(farewell?: string): Promise<void>;
  /** Settles when the port stops delivering: unplugged, failed or closed. Never rejects. */
  readonly ended: Promise<void>;
}

/** Waits for `work`, but no longer than `ms`. False when the time ran out or the work failed. */
function settledWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), ms);
    work
      .then(
        () => true,
        () => false
      )
      .then(done => {
        clearTimeout(timer);
        resolve(done);
      });
  });
}

/**
 * Opens `port` and starts reading it. Rejects when the port cannot be opened. `onProblem` hears of
 * what goes wrong afterwards, none of which is thrown.
 */
export async function openSerialLink(
  port: PortLike,
  baudRate: number,
  onLine: (line: string) => void,
  onProblem: (what: string, error: unknown) => void
): Promise<SerialLink> {
  await port.open({ baudRate, bufferSize: BUFFER_BYTES });
  const writable = port.writable;
  if (!writable) {
    await port.close();
    throw new Error("The serial port opened without a writable stream");
  }

  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let closing: Promise<void> | null = null;

  async function read(): Promise<void> {
    const split = createLineSplitter(MAX_INCOMING_LINE_LENGTH);
    const decoder = new TextDecoder();
    let failures = 0;
    // A framing or overrun error ends one stream and the port hands out another. A lost device ends them all.
    while (!closing && port.readable && failures < READ_FAILURE_LIMIT) {
      const current = port.readable.getReader();
      reader = current;
      try {
        for (;;) {
          const { value, done } = await current.read();
          if (done) return;
          failures = 0;
          for (const line of split(decoder.decode(value, { stream: true }))) {
            try {
              onLine(line);
            } catch (error) {
              onProblem("could not handle a message", error);
            }
          }
        }
      } catch (error) {
        failures++;
        if (!closing) onProblem("could not read", error);
      } finally {
        current.releaseLock();
        reader = null;
      }
    }
  }

  const ended = read().catch(error => onProblem("the reader stopped", error));

  async function shutDown(farewell?: string): Promise<void> {
    // The port refuses to close while either stream is locked, so the reader and the writer go first.
    await settledWithin(reader?.cancel() ?? Promise.resolve(), FAREWELL_TIMEOUT_MS);
    await settledWithin(ended, FAREWELL_TIMEOUT_MS);
    // Closing the writer drains what was written. Aborting discards it, which is right once the device is gone.
    const farewellSent =
      farewell !== undefined &&
      (await settledWithin(
        writer.write(encoder.encode(`${farewell}\n`)).then(() => writer.close()),
        FAREWELL_TIMEOUT_MS
      ));
    if (!farewellSent) await settledWithin(writer.abort(), FAREWELL_TIMEOUT_MS);
    try {
      writer.releaseLock();
      await port.close();
    } catch (error) {
      onProblem("could not close the port", error);
    }
  }

  return {
    ended,
    write: line => writer.write(encoder.encode(`${line}\n`)),
    close(farewell) {
      closing ??= shutDown(farewell);
      return closing;
    },
  };
}
