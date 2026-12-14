// The dev control protocol (version 1) between `bake dev` and a running native host, over TCP on
// the loopback interface.
//
// Every message is one frame: a 4-byte big-endian length, that many bytes of UTF-8 JSON (the
// header), then `header.len` payload bytes (none when `len` is absent or 0).
//
//   bake dev -> host
//     { type: 'js', seq, modules, len } + Hermes bytecode   a patch to evaluate on the live runtime
//     { type: 'css', seq, key, len } + UTF-8 CSS            the stylesheet `key` ('app.css') is now this
//     { type: 'reload', seq, build, dir, len: 0 }           load the build in `dir` in the same window
//     { type: 'restart', seq, len: 0 }                      exit (bake dev starts the host again)
//   host -> bake dev
//     { type: 'hello', platform, protocol: 1, build }       once connected (and after each reconnect)
//     { type: 'shown', build, ms, phase }                   a build's first screen is drawn
//     { type: 'applied', seq, level, ms }                   a js, css or reload frame took effect
//     { type: 'error', seq, message, needsReload }          it did not (needsReload: only a reload can)
//     { type: 'console', level, text }                      one console line of the bundle
//
// `level` says how far an update had to go: 0 a stylesheet, 1 the changed modules' components
// (their state kept), 2 the whole tree rendered again from the root, 3 a reloaded bundle.
import { createServer, type Server, type Socket } from 'node:net';

export const DEV_PROTOCOL = 1;

/** A header is a small JSON object and a payload one bundle: longer lengths are not this protocol. */
const MAX_HEADER_BYTES = 1 << 20;
const MAX_PAYLOAD_BYTES = 1 << 30;

export type DevHeader = { type: string } & Record<string, any>;

/** One frame: `header` (its `len` set to the payload's length) and the payload. */
export function encodeFrame(header: DevHeader, payload: Uint8Array = new Uint8Array(0)): Buffer {
  const text = Buffer.from(JSON.stringify({ ...header, len: payload.length }), 'utf8');
  const out = Buffer.allocUnsafe(4 + text.length + payload.length);
  out.writeUInt32BE(text.length, 0);
  text.copy(out, 4);
  out.set(payload, 4 + text.length);
  return out;
}

/**
 * Splits a byte stream into frames. Feed it every chunk; `onFrame` gets each whole frame in order.
 * Bytes that are not a frame (a header that is not a JSON object, a length no frame has) throw:
 * the caller ends the connection.
 */
export function frameReader(onFrame: (header: DevHeader, payload: Buffer) => void): (chunk: Uint8Array) => void {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
    for (;;) {
      if (pending.length < 4) return;
      const headerLen = pending.readUInt32BE(0);
      if (headerLen === 0 || headerLen > MAX_HEADER_BYTES) throw new Error(`dev frame header of ${headerLen} bytes`);
      if (pending.length < 4 + headerLen) return;
      let header: any;
      try {
        header = JSON.parse(pending.toString('utf8', 4, 4 + headerLen));
      } catch {
        throw new Error('dev frame header is not JSON');
      }
      if (!header || typeof header !== 'object' || Array.isArray(header) || typeof header.type !== 'string')
        throw new Error('dev frame header without a type');
      const len = header.len ?? 0;
      if (!Number.isInteger(len) || len < 0 || len > MAX_PAYLOAD_BYTES)
        throw new Error('dev frame `len` is not a length');
      const end = 4 + headerLen + len;
      if (pending.length < end) return;
      const payload = pending.subarray(4 + headerLen, end);
      pending = pending.subarray(end);
      onFrame(header, payload);
    }
  };
}

/** The host's answer to a js, css or reload frame. */
export type DevAnswer =
  | { ok: true; level: number; ms: number }
  | { ok: false; message: string; needsReload: boolean; timeout?: boolean };

/** A connected host. */
export interface DevHost {
  readonly platform: string;
  /** The build the host said it shows when it connected. */
  readonly build: number;
  readonly open: boolean;
  /** Sequence number of the most recently dispatched `request(...)` frame. */
  readonly lastSeq: number;
  /** Sends a frame the host does not answer. */
  send(header: DevHeader, payload?: Uint8Array): void;
  /** Sends a frame with the next `seq` and waits for its `applied` or `error`. */
  request(header: DevHeader, payload?: Uint8Array, timeoutMs?: number): Promise<DevAnswer>;
  close(): void;
}

export interface DevControlHandlers {
  /** A host said hello. */
  connected?(host: DevHost): void;
  /** A frame that answers no request: `shown`, `console`, and any other the host sends. */
  frame?(host: DevHost, header: DevHeader): void;
  disconnected?(host: DevHost): void;
}

export interface DevControlServer {
  readonly port: number;
  /** `127.0.0.1:<port>`: what a host is started with (--dev-server, $BAKE_DEV_SERVER). */
  readonly address: string;
  /** The connected host of `platform` (the one that said hello last), if any. */
  host(platform: string): DevHost | undefined;
  close(): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 15000;

/** Listens on a free loopback port for hosts. A connection is a host once its first frame is `hello`. */
export function devControlServer(handlers: DevControlHandlers = {}): Promise<DevControlServer> {
  const hosts = new Map<string, DevHost>();
  const sockets = new Set<Socket>();
  let seq = 0;
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.setNoDelay(true);
    let host: DevHost | null = null;
    const waiting = new Map<number, { settle: (a: DevAnswer) => void; timer: ReturnType<typeof setTimeout> }>();
    const answer = (n: number, a: DevAnswer) => {
      const w = waiting.get(n);
      if (!w) return;
      waiting.delete(n);
      clearTimeout(w.timer);
      w.settle(a);
    };
    const write = (header: DevHeader, payload?: Uint8Array) => {
      if (!socket.destroyed) socket.write(encodeFrame(header, payload));
    };
    const read = frameReader((header) => {
      if (!host) {
        if (header.type !== 'hello' || header.protocol !== DEV_PROTOCOL) {
          socket.destroy();
          return;
        }
        const platform = String(header.platform);
        let lastSeq = 0;
        host = {
          platform,
          build: Number(header.build) || 0,
          get open() {
            return !socket.destroyed;
          },
          get lastSeq() {
            return lastSeq;
          },
          send: write,
          request(h, payload, timeoutMs = REQUEST_TIMEOUT_MS) {
            const n = ++seq;
            lastSeq = n;
            return new Promise<DevAnswer>((settle) => {
              if (socket.destroyed) {
                settle({ ok: false, message: 'the host is not connected', needsReload: true });
                return;
              }
              const timer = setTimeout(
                () =>
                  answer(n, {
                    ok: false,
                    message: `the host did not answer within ${timeoutMs / 1000} s`,
                    needsReload: true,
                    timeout: true,
                  }),
                timeoutMs,
              );
              waiting.set(n, { settle, timer });
              write({ ...h, seq: n }, payload);
            });
          },
          close: () => socket.destroy(),
        };
        // A host that connects again (its window was reloaded) replaces its earlier connection.
        hosts.set(platform, host);
        handlers.connected?.(host);
        return;
      }
      if (header.type === 'applied' && waiting.has(header.seq))
        answer(header.seq, { ok: true, level: Number(header.level ?? 1), ms: Number(header.ms ?? 0) });
      else if (header.type === 'error' && waiting.has(header.seq))
        answer(header.seq, {
          ok: false,
          message: String(header.message ?? 'the host could not apply the update'),
          needsReload: header.needsReload === true,
        });
      else handlers.frame?.(host, header);
    });
    socket.on('data', (chunk) => {
      try {
        read(chunk);
      } catch {
        socket.destroy();
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      sockets.delete(socket);
      for (const n of [...waiting.keys()])
        answer(n, { ok: false, message: 'the host closed the connection', needsReload: true });
      if (!host) return;
      if (hosts.get(host.platform) === host) hosts.delete(host.platform);
      handlers.disconnected?.(host);
    });
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      done({
        port,
        address: `127.0.0.1:${port}`,
        host: (platform) => hosts.get(platform),
        close: () =>
          new Promise<void>((closed) => {
            for (const s of sockets) s.destroy();
            server.close(() => closed());
          }),
      });
    });
  });
}
