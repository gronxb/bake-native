// Run node tests/e2e/support/websocket/server.ts [LAN address] to try the Brownfield example manually.
import { WebSocketServer } from 'ws';

export function echoServer(host: string, port: number) {
  const server = new WebSocketServer({ host, port, maxPayload: 1024 });
  server.on('connection', (socket) => {
    socket.on('error', () => socket.terminate());
    socket.on('message', (data, binary) => socket.send(data, { binary }));
  });
  return server;
}

if (import.meta.main) {
  const host = process.argv[2] || '127.0.0.1';
  echoServer(host, 8792).on('listening', () => console.log('WebSocket echo listening on ws://' + host + ':8792'));
}
