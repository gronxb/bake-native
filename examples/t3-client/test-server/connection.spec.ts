// The app's connection code against the test server, over real HTTP and WebSocket, in Node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Effect from 'effect/Effect';
import * as AtomRegistry from 'effect/reactivity/AtomRegistry';
import { CATALOG_KEY, makeCatalogStore } from '../src/connection/catalog-store.ts';
import { minuteAtom, type ServerStatus, startClient } from '../src/connection/client.ts';
import { wakeupAfter } from '../src/connection/wakeup.ts';
import type { ThreadSection } from '../src/state/thread-list.ts';
import { memoryHost } from './memory-host.ts';
import { addSampleThreads } from './sample.ts';
import { PAIRING_CODE, startTestServer } from './server.ts';
import { until } from './until.ts';

const connected = (servers: readonly ServerStatus[] | null) => servers?.[0]?.phase === 'connected';
const titles = (sections: readonly ThreadSection[], id: ThreadSection['id']) =>
  sections.find((section) => section.id === id)?.threads.map((thread) => thread.title) ?? [];

test('pairs, connects, and connects again after a restart', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const device = memoryHost();
  const client = await startClient(device);
  t.after(() => client.close());
  assert.deepEqual(await until(client.servers, (servers) => servers !== null), []);

  assert.equal(await client.pair(server.pairingUrl), 'environment-test');
  assert.deepEqual(await until(client.servers, connected), [
    { id: 'environment-test', label: 'Test server', phase: 'connected', text: 'Connected', hasThreads: false },
  ]);

  const secret = [...device.secretsMap.values()].join();
  const token = (JSON.parse(secret) as { credential: { token: string } }).credential.token;
  assert.ok(token.length > 0);
  assert.ok(!device.settingsMap.get(CATALOG_KEY)!.includes(token), 'the token is only in the secure store');
  assert.ok(![...device.settingsMap.values(), secret].join().includes(PAIRING_CODE));

  await client.close();
  const again = await startClient(memoryHost(device));
  t.after(() => again.close());
  await until(again.servers, connected);
});

test('lists the threads and follows changes', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  addSampleThreads(server.conversations, 3);
  const device = memoryHost();
  const client = await startClient(device);
  t.after(() => client.close());
  await client.pair(server.pairingUrl);
  const sections = await until(client.threads, (value) => value.length > 0);
  assert.deepEqual(titles(sections, 'pinned'), ['Prepare the 2.4 release notes']);
  assert.deepEqual(titles(sections, 'settled'), ['Finished task 1', 'Finished task 2', 'Finished task 3']);
  assert.equal(titles(sections, 'active').length, 5);
  const row = (id: string) =>
    client.threads
      .get()
      .flatMap((section) => section.threads)
      .find((thread) => thread.threadId === id);
  assert.deepEqual([row('login')?.status, row('login')?.project, row('login')?.time], ['Working', 'atlas-api', '2m']);
  assert.equal(row('failed')?.status, 'Failed');

  server.conversations.setThread('login', { title: 'Renamed', status: 'completed', activeRunId: null });
  await until(client.threads, () => row('login')?.title === 'Renamed' && row('login')?.status === 'Done');
  server.conversations.removeThread('login');
  await until(client.threads, () => row('login') === undefined);

  // Changes made while the client was away are there after it comes back; until then the rows stay.
  server.host.dropSockets();
  await until(client.servers, (servers) => !connected(servers));
  assert.equal(titles(client.threads.get(), 'active').length, 4);
  server.conversations.setThread('new', { title: 'Made while away' });
  await until(client.threads, (value) => titles(value, 'active').includes('Made while away'));

  await client.removeServer('environment-test');
  await until(client.servers, (servers) => servers?.length === 0);
  await until(client.threads, (value) => value.length === 0);
  assert.equal(device.secretsMap.size, 0, 'the token is forgotten');
  // T3 Code keeps the bare id of a removed server, but neither its name nor its address.
  const saved = [...device.settingsMap.values()].join();
  assert.ok(!saved.includes('Test server') && !saved.includes('127.0.0.1'));
  await client.pair(server.pairingUrl);
  await until(client.threads, (value) => titles(value, 'active').includes('Made while away'));
});

test('connects again by itself after the server drops the socket', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const client = await startClient(memoryHost());
  t.after(() => client.close());
  await client.pair(server.pairingUrl);
  await until(client.servers, connected);
  server.host.dropSockets();
  await until(client.servers, (servers) => !connected(servers));
  await until(client.servers, connected);
  assert.equal(server.host.sockets.length, 2);
});

test('a bad pairing link says what is wrong and saves nothing', async (t) => {
  const device = memoryHost();
  const client = await startClient(device);
  t.after(() => client.close());
  await assert.rejects(client.pair('http://127.0.0.1:1/pair'), /token|code/i);
  const server = await startTestServer();
  t.after(() => server.close());
  await assert.rejects(client.pair(server.pairingUrl.replace(PAIRING_CODE, 'WRONG')), (error: Error) => {
    t.diagnostic(error.message);
    return error.message.length > 0;
  });
  assert.equal(device.secretsMap.size, 0);
});

test('a return to the app probes, and a long absence resynchronises', () => {
  assert.equal(wakeupAfter(null, 5), null);
  assert.equal(wakeupAfter(0, 9_999), 'application-active-probe');
  assert.equal(wakeupAfter(0, 10_000), 'application-active-long');
});

test('retries a failed credential deletion after restart without restoring the credential', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const device = memoryHost();
  const client = await startClient(device);
  try {
    await client.pair(server.pairingUrl);
    await until(client.servers, connected);
  } finally {
    await client.close();
  }

  device.secrets.delete = async () => {
    throw new Error('store unavailable');
  };
  const catalog = makeCatalogStore(device);
  await assert.rejects(Effect.runPromise(catalog.update((doc) => ({ ...doc, credentials: [] }))), /store unavailable/);
  assert.equal(device.secretsMap.size, 1);

  const restarted = makeCatalogStore(memoryHost(device));
  assert.deepEqual((await Effect.runPromise(restarted.read)).credentials, []);
  assert.equal(device.secretsMap.size, 0);
});

test('the visible thread list clock advances at every minute boundary', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 59_000 });
  const registry = AtomRegistry.make();
  const release = registry.subscribe(minuteAtom, () => {});
  try {
    assert.equal(registry.get(minuteAtom), 59_000);
    t.mock.timers.tick(1_000);
    assert.equal(registry.get(minuteAtom), 60_000);
    t.mock.timers.tick(60_000);
    assert.equal(registry.get(minuteAtom), 120_000);
  } finally {
    release();
    registry.dispose();
  }
});
