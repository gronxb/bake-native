// A server for tests: T3 Code's own fake host (client-runtime/testkit) behind a real HTTP and
// WebSocket port. It never runs a model and keeps nothing.
//
//   node test-server/server.ts [port]
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { EnvironmentId } from '@t3tools/contracts/baseSchemas';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { WebSocketServer } from 'ws';
import { type FakeHost, makeFakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

export const PAIRING_CODE = 'TESTCODE';

export interface TestServer {
  readonly url: string;
  readonly pairingUrl: string;
  readonly host: FakeHost;
  close(): Promise<void>;
}

export async function startTestServer(port = 0, address = '127.0.0.1'): Promise<TestServer> {
  const scope = Effect.runSync(Scope.make());
  const origin = 'http://test-server.invalid';
  const host = await Effect.runPromise(
    makeFakeHost({
      environmentId: EnvironmentId.make('environment-test'),
      label: 'Test server',
      httpBaseUrl: origin,
      pairingTokens: { [PAIRING_CODE]: {} },
    }).pipe(Scope.provide(scope)),
  );

  const http = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers))
      if (typeof value === 'string') headers.set(name, value);
    try {
      const reply = await host.handleFetch(new URL(request.url ?? '/', origin), {
        method: request.method ?? 'GET',
        headers,
        ...(chunks.length > 0 ? { body: Buffer.concat(chunks).toString('utf8') } : {}),
      });
      response.writeHead(reply.status, Object.fromEntries(reply.headers));
      response.end(Buffer.from(await reply.arrayBuffer()));
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });

  const sockets = new WebSocketServer({ server: http });
  sockets.on('connection', (socket, request) => {
    const fake = host.openSocket(new URL(request.url ?? '/', origin.replace('http', 'ws')).toString());
    const early: string[] = [];
    fake.addEventListener('open', () => {
      for (const text of early.splice(0)) fake.send(text);
    });
    fake.addEventListener('message', (event) => socket.send(String(event.data)));
    fake.addEventListener('close', (event) => socket.close(event.code ?? 1000, event.reason ?? ''));
    socket.on('message', (data) => (fake.readyState === 1 ? fake.send(String(data)) : early.push(String(data))));
    socket.on('close', () => fake.close());
  });

  await new Promise<void>((resolve) => http.listen(port, address, resolve));
  const url = `http://${address}:${(http.address() as AddressInfo).port}`;
  return {
    url,
    pairingUrl: `${url}/pair#token=${PAIRING_CODE}`,
    host,
    async close() {
      for (const socket of sockets.clients) socket.terminate();
      await new Promise((resolve) => http.close(resolve));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startTestServer(Number(process.argv[2] ?? 0));
  console.log(`Pair with ${server.pairingUrl}`);
}
