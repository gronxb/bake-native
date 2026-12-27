// A server for tests: T3 Code's own fake host (client-runtime/testkit) behind a real HTTP and
// WebSocket port. It never runs a model and keeps nothing.
//
//   node test-server/server.ts [port] [address]
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { EnvironmentId } from '@t3tools/contracts/baseSchemas';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { WebSocketServer } from 'ws';
import { serveAccess } from './access.ts';
import { type Conversations, serveConversations } from './conversations.ts';
import { serveCommandOutput } from './command-output.ts';
import { serveFiles } from './files.ts';
import { serveGit } from './git.ts';
import { type Commands, serveCommands } from './commands.ts';
import { PROVIDERS } from './providers.ts';
import { addSampleMessages } from './sample-messages.ts';
import type { AskKind } from './sample-requests.ts';
import { addSampleThreads } from './sample.ts';
import { type FakeHost, makeFakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

export const PAIRING_CODE = 'TESTCODE';

/** Lets a page of another origin use the server; a native app needs none of this. */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*, authorization',
  'access-control-allow-methods': '*',
};

export interface TestServer {
  readonly url: string;
  readonly pairingUrl: string;
  readonly host: FakeHost;
  readonly conversations: Conversations;
  readonly commands: Commands;
  close(): Promise<void>;
}

export async function startTestServer(port = 0, address = '127.0.0.1', label = 'Test server'): Promise<TestServer> {
  const scope = Effect.runSync(Scope.make());
  const origin = 'http://test-server.invalid';
  const host = await Effect.runPromise(
    makeFakeHost({
      // A client takes two addresses with one id for one server, so a server with a name of its own has its own id.
      environmentId: EnvironmentId.make(
        label === 'Test server' ? 'environment-test' : `environment-${label.toLowerCase().replaceAll(' ', '-')}`,
      ),
      label,
      httpBaseUrl: origin,
      pairingTokens: { [PAIRING_CODE]: {} },
      serverConfig: { providers: PROVIDERS },
      capabilities: { repositoryIdentity: true, commandOutputStreaming: true },
    }).pipe(Scope.provide(scope)),
  );
  const conversations = serveConversations(host);
  const commands = serveCommands(host, conversations);
  serveAccess(host);
  serveFiles(host);
  const git = serveGit(host);
  serveCommandOutput(host, conversations);

  /** What a tester can make happen with a request, such as `curl <url>/test/drop`. */
  const actions: Record<string, (query: URLSearchParams) => void> = {
    drop: () => host.dropSockets(),
    refuse: () => commands.refuseNext(),
    rename: (query) => conversations.setThread(query.get('id')!, { title: query.get('title')! }),
    write: (query) => commands.write(query.get('id')!, Number(query.get('ms') ?? 40)),
    ask: (query) => void commands.ask(query.get('id')!, (query.get('kind') ?? 'command') as AskKind),
    queue: (query) => void conversations.timeline(query.get('id')!).enqueue(query.get('text')!),
    keep: (query) => void (conversations.timeline(query.get('id')!).keepBack = true),
    long: () => git.addLongChange(),
    remove: (query) => conversations.removeThread(query.get('id')!),
  };

  const http = createServer(async (request, response) => {
    if (request.method === 'OPTIONS') return void response.writeHead(204, CORS).end();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers))
      if (typeof value === 'string') headers.set(name, value);
    try {
      const url = new URL(request.url ?? '/', origin);
      const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
      const act = url.pathname.startsWith('/test/') ? actions[url.pathname.slice(6)] : undefined;
      if (act) {
        act(url.searchParams);
        return void response.writeHead(204).end();
      }
      // The fake host takes any code; a real one refuses an unknown one, and so does this server.
      const code = url.pathname === '/oauth/token' ? new URLSearchParams(body ?? '').get('subject_token') : null;
      const reply =
        code !== null && code !== PAIRING_CODE
          ? Response.json(
              {
                _tag: 'EnvironmentAuthInvalidError',
                code: 'auth_invalid',
                reason: 'invalid_credential',
                traceId: 'test',
              },
              { status: 401 },
            )
          : await host.handleFetch(url, {
              method: request.method ?? 'GET',
              headers,
              ...(body === null ? {} : { body }),
            });
      response.writeHead(reply.status, { ...Object.fromEntries(reply.headers), ...CORS });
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
    conversations,
    commands,
    async close() {
      commands.close();
      for (const socket of sockets.clients) socket.terminate();
      await new Promise((resolve) => http.close(resolve));
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startTestServer(Number(process.argv[2] ?? 0), process.argv[3], process.argv[4]);
  addSampleThreads(server.conversations);
  addSampleMessages(server.conversations);
  console.log(`Pair with ${server.pairingUrl}`);
}
