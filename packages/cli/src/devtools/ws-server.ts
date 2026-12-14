// Zero-dependency RFC-6455 WebSocket server over Node's `http.Server`.
// Used by BakeNative's built-in Chrome DevTools (CDP) & Rozenite bridge so `bake-native`
// stays free of extra runtime dependencies.
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024; // 16 MiB cap to guard against unbounded buffering

export interface WsConnection {
  readonly url: string;
  readonly open: boolean;
  sendText(text: string): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (text: string) => void): void;
  onClose(handler: () => void): void;
}

/** Allowed browser origins for loopback DevTools WebSocket connections (prevents CSWSH). */
export function isAllowedDevToolsOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Non-browser clients & devtools:// often omit Origin
  if (
    origin.startsWith('devtools://') ||
    origin.startsWith('chrome-devtools://') ||
    origin.startsWith('edge://')
  ) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

export function computeAcceptKey(secWebSocketKey: string): string {
  return createHash('sha1').update(secWebSocketKey.trim() + WS_GUID).digest('base64');
}

export function encodeTextFrame(text: string): Buffer {
  return encodeFrame(0x1, Buffer.from(text, 'utf8'));
}

export function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len < 65536) headerLen = 4;
  else if (len >= 65536) headerLen = 10;

  const out = Buffer.allocUnsafe(headerLen + len);
  out[0] = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    out[1] = len;
  } else if (len < 65536) {
    out[1] = 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = 127;
    out.writeBigUInt64BE(BigInt(len), 2);
  }
  payload.copy(out, headerLen);
  return out;
}

/**
 * Complete an RFC-6455 WebSocket upgrade on `req`/`socket`.
 * Returns null (and writes an HTTP error response) if the handshake or Origin is invalid.
 */
export function acceptWebSocketUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): WsConnection | null {
  const upgrade = String(req.headers.upgrade ?? '').toLowerCase();
  const key = req.headers['sec-websocket-key'];
  if (upgrade !== 'websocket' || typeof key !== 'string' || !key.trim()) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }
  if (!isAllowedDevToolsOrigin(req.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }

  const accept = computeAcceptKey(key);
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n'),
  );

  let closed = false;
  let buffer: Buffer = head.length ? Buffer.from(head) : Buffer.alloc(0);
  let fragmentedOpcode = 0;
  let fragments: Buffer[] = [];
  let fragmentedBytes = 0;

  const messageHandlers = new Set<(text: string) => void>();
  const closeHandlers = new Set<() => void>();

  const finishClose = () => {
    if (closed) return;
    closed = true;
    for (const fn of [...closeHandlers]) {
      try {
        fn();
      } catch {}
    }
    closeHandlers.clear();
    messageHandlers.clear();
  };

  const sendRaw = (frame: Buffer) => {
    if (!closed && !socket.destroyed) {
      try {
        socket.write(frame);
      } catch {
        socket.destroy();
      }
    }
  };

  const close = (code = 1000, reason = '') => {
    if (closed) return;
    // RFC 6455 §5.5: control frame payload must not exceed 125 bytes (2-byte code + <=123-byte reason).
    const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 123);
    const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    sendRaw(encodeFrame(0x8, payload));
    socket.end();
    finishClose();
  };

  const pump = () => {
    while (!closed && buffer.length >= 2) {
      const b0 = buffer[0];
      const b1 = buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      if (rsv !== 0 || !masked) {
        // RFC 6455 §5.1 & §5.2: client-to-server frames must be masked and RSV bits must be 0.
        close(1002, 'Protocol error');
        return;
      }
      const isControl = (opcode & 0x08) !== 0;
      if (isControl && !fin) {
        close(1002, 'Fragmented control frame');
        return;
      }
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        const bigLen = buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_MESSAGE_BYTES)) {
          close(1009, 'Message too big');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (isControl && payloadLen > 125) {
        close(1002, 'Control frame too large');
        return;
      }
      if (payloadLen > MAX_MESSAGE_BYTES) {
        close(1009, 'Message too big');
        return;
      }

      const maskLen = 4;
      const frameEnd = offset + maskLen + payloadLen;
      if (buffer.length < frameEnd) return;

      const payload = Buffer.allocUnsafe(payloadLen);
      const mask = buffer.subarray(offset, offset + 4);
      const dataStart = offset + 4;
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buffer[dataStart + i] ^ mask[i & 3];
      }

      buffer = frameEnd === buffer.length ? Buffer.alloc(0) : buffer.subarray(frameEnd);

      // Control frames (ping, pong, close) — may interleave inside fragmented data messages.
      if (opcode === 0x8) {
        close(1000);
        return;
      }
      if (opcode === 0x9) {
        sendRaw(encodeFrame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) {
        continue;
      }
      if (opcode !== 0x0 && opcode !== 0x1 && opcode !== 0x2) {
        close(1002, 'Unsupported opcode');
        return;
      }

      // Data frames (text / binary / continuation)
      if (opcode !== 0) {
        if (fragmentedOpcode !== 0) {
          close(1002, 'Unexpected new data frame');
          return;
        }
        fragmentedOpcode = opcode;
        fragments = [payload];
        fragmentedBytes = payload.length;
      } else {
        if (fragmentedOpcode === 0) {
          close(1002, 'Unexpected continuation frame');
          return;
        }
        fragmentedBytes += payload.length;
        if (fragmentedBytes > MAX_MESSAGE_BYTES) {
          close(1009, 'Message too big');
          return;
        }
        fragments.push(payload);
      }

      if (fin) {
        const full = fragments.length === 1 ? fragments[0] : Buffer.concat(fragments);
        const op = fragmentedOpcode;
        fragmentedOpcode = 0;
        fragments = [];
        fragmentedBytes = 0;
        if (op === 0x1) {
          const text = full.toString('utf8');
          for (const fn of [...messageHandlers]) {
            try {
              fn(text);
            } catch {}
          }
        }
      }
    }
  };

  socket.on('data', (chunk: Buffer) => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    pump();
  });
  socket.on('close', finishClose);
  socket.on('error', finishClose);

  if (buffer.length) queueMicrotask(pump);

  return {
    url: req.url ?? '/',
    get open() {
      return !closed && !socket.destroyed;
    },
    sendText(text: string) {
      sendRaw(encodeTextFrame(text));
    },
    close,
    onMessage(handler) {
      messageHandlers.add(handler);
    },
    onClose(handler) {
      closeHandlers.add(handler);
    },
  };
}
