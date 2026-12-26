// A long thread against the test server: pages, live text, folded work, a lost connection.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { startClient } from '../src/connection/client.ts';
import type { TimelineRow } from '../src/state/timeline.ts';
import { memoryHost } from './memory-host.ts';
import { RICH_ANSWER, addSampleMessages, writeAnswer } from './sample-messages.ts';
import { addSampleThreads } from './sample.ts';
import { startTestServer } from './server.ts';
import { until } from './until.ts';

async function openThread(t: TestContext, turns: number, keepBack = false) {
  const server = await startTestServer();
  t.after(() => server.close());
  addSampleThreads(server.conversations, 1);
  addSampleMessages(server.conversations, turns);
  server.conversations.timeline('cache').keepBack = keepBack;
  const client = await startClient(memoryHost());
  t.after(() => client.close());
  const serverId = await client.pair(server.pairingUrl);
  await until(client.threads, (sections) => sections.length > 0);
  const view = client.thread(serverId, 'cache');
  t.after(view.rows.subscribe(() => {}));
  t.after(view.status.subscribe(() => {}));
  await until(view.status, (status) => status.phase === 'live');
  return { server, client, view, timeline: server.conversations.timeline('cache') };
}
const messages = (rows: readonly TimelineRow[]) => rows.filter((row) => row.kind === 'user' || row.kind === 'answer');

test('loads a thread of 1,040 messages page by page, in order and without repeats', async (t) => {
  const { view, timeline } = await openThread(t, 520);
  assert.equal(view.status.get().earlier, 'more');
  const first = view.rows.get();
  let loads = 0;
  while (view.status.get().earlier === 'more') {
    await view.loadEarlier();
    loads += 1;
    assert.ok(loads < 100);
  }
  const rows = view.rows.get();
  t.diagnostic(`${timeline.items.length} items, ${rows.length} rows, ${loads} older pages`);
  assert.equal(messages(rows).length, 1040);
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
  assert.match((rows[0] as { text: string }).text, /^Signing in sends me back/);
  assert.equal(rows.at(-1), first.at(-1), 'a row that did not change is the same object');
});

test('folds finished work, and keeps the answer in the open', async (t) => {
  const { view } = await openThread(t, 1);
  assert.deepEqual(
    view.rows.get().map((row) => row.kind),
    ['user', 'work', 'answer'],
  );
  const work = view.rows.get()[1]!;
  assert.ok(work.kind === 'work');
  assert.equal(work.label, 'Worked for 20s');
  assert.deepEqual(
    work.steps.map((step) => [step.kind, step.state, step.label]),
    [
      ['thought', 'done', 'The loop needs two pages that send to each other. I start with the guard and the cookie.'],
      ['command', 'done', 'rg -n "redirect" src'],
      ['edit', 'done', 'Edited guard.ts'],
      ['command', 'done', 'pnpm test guard'],
    ],
  );
  const read = await view.readStep(work.steps[1]!.id);
  assert.match(read!.detail!.text, /src\/guard\.ts:12/);
});

test('asks for the steps and the output that the server kept back', async (t) => {
  const { view } = await openThread(t, 2, true);
  const work = () => view.rows.get().find((row) => row.kind === 'work')!;
  const kinds = () => view.rows.get().map((row) => row.kind);
  assert.deepEqual(kinds(), ['user', 'work', 'answer', 'user', 'answer']);
  assert.deepEqual([work().steps.length, work().deferred.length], [1, 1]);

  // The server answers in two parts; T3 Code's own code asks for both.
  await view.loadWork(work().deferred);
  await until(view.rows, () => work().deferred.length === 0);
  assert.deepEqual(
    work().steps.map((step) => step.label),
    [
      'The loop needs two pages that send to each other. I start with the guard and the cookie.',
      'rg -n "redirect" src',
      'Edited guard.ts',
      'pnpm test guard',
    ],
  );
  assert.deepEqual(kinds(), ['user', 'work', 'answer', 'user', 'answer']);

  const command = work().steps[1]!;
  assert.equal(command.detailOnServer, true);
  assert.doesNotMatch(command.detail?.text ?? '', /guard\.ts:12/);
  const read = await view.readStep(command.id);
  assert.match(read!.detail!.text, /src\/guard\.ts:12/);
  assert.equal(read!.detailOnServer, false);
});

test('shows an answer while it is written; only its row and its last block change', async (t) => {
  const { view, timeline } = await openThread(t, 4);
  const before = view.rows.get();
  const seen = new Set<string>();
  let blocksKept = true;
  let last: ReturnType<typeof view.blocks> = [];
  t.after(
    view.rows.subscribe(() => {
      const row = view.rows.get().findLast((entry) => entry.kind === 'answer');
      if (row?.kind !== 'answer' || !row.live) return;
      seen.add(row.text);
      const blocks = view.blocks(row.text);
      if (last.length > 1 && blocks[0] !== last[0]) blocksKept = false;
      last = blocks;
    }),
  );
  await writeAnswer(timeline, { everyMs: 1 });
  await until(view.rows, (rows) => rows.at(-1)?.kind === 'answer' && rows.length === before.length + 3);
  const rows = view.rows.get();
  t.diagnostic(`${seen.size} states of the live answer`);
  assert.ok(seen.size > 10);
  assert.ok(blocksKept);
  assert.equal((rows.at(-1) as { text: string }).text, RICH_ANSWER);
  assert.deepEqual(
    rows.slice(0, before.length).map((row, index) => row === before[index]),
    before.map(() => true),
  );
});

test('text written while the connection is down is there after it comes back', async (t) => {
  const { server, view, timeline } = await openThread(t, 2);
  const writing = writeAnswer(timeline, { everyMs: 15 });
  await until(view.rows, (rows) => rows.some((row) => row.kind === 'answer' && row.live && row.text.length > 100));
  server.host.dropSockets();
  await writing;
  await until(view.rows, (rows) => (rows.at(-1) as { text?: string }).text === RICH_ANSWER);
});

test('an open thread follows a server that started again from zero', async (t) => {
  const { server, view } = await openThread(t, 20);
  const port = Number(new URL(server.url).port);
  await server.close();
  const next = await startTestServer(port);
  t.after(() => next.close());
  addSampleThreads(next.conversations, 1);
  addSampleMessages(next.conversations, 1);
  await writeAnswer(next.conversations.timeline('cache'), { everyMs: 1, text: 'Written after the restart.' });
  await until(view.rows, (rows) => (rows.at(-1) as { text?: string }).text === 'Written after the restart.');
});

test('Stop ends an answer that the agent writes by itself', async (t) => {
  const { server, view, client } = await openThread(t, 1);
  server.commands.write('cache', 20);
  await until(view.rows, (rows) => rows.some((row) => row.kind === 'answer' && row.live && row.text.length > 40));
  await client.composer('environment-test', 'cache').stop();
  await until(view.rows, (rows) => !rows.some((row) => row.kind === 'answer' && row.live));
  assert.notEqual((view.rows.get().findLast((row) => row.kind === 'answer') as { text: string }).text, RICH_ANSWER);
});
