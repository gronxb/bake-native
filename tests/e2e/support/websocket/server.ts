// Run node tests/e2e/support/websocket/server.ts [LAN address] to try the Brownfield example manually.
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';

export interface RecordedCloseFrame {
  /** Exact unmasked RFC 6455 Close control frame payload received from the client (null if none). */
  payload: Buffer | null;
  code: number;
  reason: string;
}

/**
 * Parses a stream of masked RFC 6455 client frames and returns the unmasked payload of the first
 * Close control frame (opcode 0x8), or null if no complete Close frame was present.
 */
export function extractClientClosePayload(raw: Buffer): Buffer | null {
  let offset = 0;
  while (offset + 2 <= raw.length) {
    const opcode = raw[offset] & 0x0f;
    const masked = (raw[offset + 1] & 0x80) !== 0;
    let length = raw[offset + 1] & 0x7f;
    offset += 2;
    if (length === 126) {
      if (offset + 2 > raw.length) return null;
      length = raw.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (offset + 8 > raw.length) return null;
      length = Number(raw.readBigUInt64BE(offset));
      offset += 8;
    }
    const maskBytes = masked ? 4 : 0;
    if (offset + maskBytes + length > raw.length) return null;
    const mask = masked ? raw.subarray(offset, offset + 4) : null;
    offset += maskBytes;
    const payload = Buffer.from(raw.subarray(offset, offset + length));
    if (mask) {
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    }
    offset += length;
    if (opcode === 0x8) return payload;
  }
  return null;
}

export function echoServer(host: string, port: number) {
  const server = new WebSocketServer({ host, port, maxPayload: 1024 });
  server.on('connection', (socket) => {
    socket.on('error', () => socket.terminate());
    socket.on('message', (data, binary) => socket.send(data, { binary }));
  });
  return server;
}

/**
 * Attaches a raw TCP data tap (prepended ahead of `ws`'s in-place unmasker) to every connection
 * on `server`, recording each client's unmasked RFC 6455 Close frame payload in arrival order.
 */
export function recordCloseFrames(server: WebSocketServer): RecordedCloseFrame[] {
  const recorded: RecordedCloseFrame[] = [];
  server.on('connection', (socket) => {
    const chunks: Buffer[] = [];
    const rawSocket = (socket as unknown as { _socket?: Duplex })._socket;
    rawSocket?.prependListener('data', (chunk: Buffer) => {
      chunks.push(Buffer.from(chunk));
    });
    socket.once('close', (code, reason) => {
      recorded.push({
        payload: extractClientClosePayload(Buffer.concat(chunks)),
        code,
        reason: reason.toString('utf8'),
      });
    });
  });
  return recorded;
}

if (import.meta.main) {
  const host = process.argv[2] || '127.0.0.1';
  echoServer(host, 8792).on('listening', () => console.log('WebSocket echo listening on ws://' + host + ':8792'));
}
