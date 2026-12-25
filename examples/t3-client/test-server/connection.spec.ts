// The app's connection code against the test server, over real HTTP and WebSocket, in Node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOG_KEY } from '../src/connection/catalog-store.ts';
import { type Client, type ServerStatus, startClient } from '../src/connection/client.ts';
import { wakeupAfter } from '../src/connection/wakeup.ts';
import { memoryHost } from './memory-host.ts';
import { PAIRING_CODE, startTestServer } from './server.ts';

function until(client: Client, accept: (servers: readonly ServerStatus[]) => boolean) {
  return new Promise<readonly ServerStatus[]>((resolve, reject) => {
    let last: readonly ServerStatus[] = [];
    const timer = setTimeout(() => reject(new Error(`last seen: ${JSON.stringify(last)}`)), 15_000);
    const stop = client.onServers((servers) => {
      last = servers;
      if (!accept(servers)) return;
      clearTimeout(timer);
      queueMicrotask(() => stop());
      resolve(servers);
    });
  });
}
const connected = (servers: readonly ServerStatus[]) => servers[0]?.phase === 'connected';

test('pairs, connects, and connects again after a restart', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const device = memoryHost();
  const client = await startClient(device);
  t.after(() => client.close());
  assert.deepEqual(await until(client, () => true), []);

  assert.equal(await client.pair(server.pairingUrl), 'environment-test');
  assert.deepEqual(await until(client, connected), [
    { id: 'environment-test', label: 'Test server', phase: 'connected' },
  ]);

  const secret = [...device.secretsMap.values()].join();
  const token = (JSON.parse(secret) as { credential: { token: string } }).credential.token;
  assert.ok(token.length > 0);
  assert.ok(!device.settingsMap.get(CATALOG_KEY)!.includes(token), 'the token is only in the secure store');
  assert.ok(![...device.settingsMap.values(), secret].join().includes(PAIRING_CODE));

  await client.close();
  const again = await startClient(memoryHost(device));
  t.after(() => again.close());
  await until(again, connected);
});

test('connects again by itself after the server drops the socket', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const client = await startClient(memoryHost());
  t.after(() => client.close());
  await client.pair(server.pairingUrl);
  await until(client, connected);
  server.host.dropSockets();
  await until(client, (servers) => !connected(servers));
  await until(client, connected);
  assert.equal(server.host.sockets.length, 2);
});

test('a bad pairing link says what is wrong and saves nothing', async (t) => {
  const device = memoryHost();
  const client = await startClient(device);
  t.after(() => client.close());
  await assert.rejects(client.pair('http://127.0.0.1:1/pair'), /token|code/i);
  assert.equal(device.secretsMap.size, 0);
});

test('a return to the app probes, and a long absence resynchronises', () => {
  assert.equal(wakeupAfter(null, 5), null);
  assert.equal(wakeupAfter(0, 9_999), 'application-active-probe');
  assert.equal(wakeupAfter(0, 10_000), 'application-active-long');
});
