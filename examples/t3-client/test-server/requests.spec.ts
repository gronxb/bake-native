// Approvals and questions, over real HTTP and WebSocket, in Node.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { startClient } from '../src/connection/client.ts';
import type { Approval, QuestionSet } from '../src/state/requests.ts';
import { memoryHost } from './memory-host.ts';
import { addSampleThreads } from './sample.ts';
import type { AskKind } from './sample-requests.ts';
import { startTestServer } from './server.ts';
import { until } from './until.ts';

const ID = 'cache';

async function open(t: TestContext) {
  const server = await startTestServer();
  t.after(() => server.close());
  addSampleThreads(server.conversations, 0);
  const client = await startClient(memoryHost());
  t.after(() => client.close());
  const serverId = await client.pair(server.pairingUrl);
  await until(client.threads, (sections) => sections.length > 0);
  const view = client.thread(serverId, ID);
  const requests = client.requests(serverId, ID);
  t.after(view.rows.subscribe(() => {}));
  t.after(requests.state.subscribe(() => {}));
  await until(view.status, (status) => status.phase === 'live');
  const { state } = requests;
  return {
    server,
    client,
    serverId,
    view,
    requests,
    state,
    async ask<Kind extends (Approval | QuestionSet)['kind']>(asked: AskKind, kind: Kind) {
      const id = server.commands.ask(ID, asked);
      const { current } = await until(state, (value) => value.current?.id === id);
      assert.equal(current?.kind, kind);
      return current as Extract<Approval | QuestionSet, { kind: Kind }>;
    },
    settled: () => until(state, (value) => value.current === null),
    listed: () =>
      client.threads
        .get()
        .flatMap((section) => section.threads)
        .find((thread) => thread.threadId === ID)?.status,
  };
}
const lastReply = (server: { commands: { received: readonly unknown[] } }) =>
  server.commands.received.at(-1) as { type: string; decision?: string; answers?: unknown };

test('shows a request, sends the decision, and the list says that the thread waits', async (t) => {
  const { server, client, requests, state, ask, settled, listed } = await open(t);
  const request = await ask('command', 'approval');
  assert.equal(request.title, 'Run this command?');
  assert.deepEqual(request.text, [{ text: 'npm run migrate -- --name add_cache_key' }]);
  assert.deepEqual(request.notes, ['It writes to the database.']);
  assert.deepEqual(
    request.choices.map((choice) => choice.decision),
    ['accept', 'acceptForSession', 'decline'],
  );
  await until(client.threads, () => listed() === 'Needs approval');

  const reply = requests.decide(request.id, 'accept');
  assert.equal(state.get().replying, true);
  void requests.decide(request.id, 'decline'); // a second press sends nothing
  await reply;
  await settled();
  assert.equal(server.commands.received.length, 1);
  assert.equal(lastReply(server).decision, 'accept');
  await until(client.threads, () => listed() !== 'Needs approval');
});

test('names what a screen would not draw, and leaves out a choice for the whole project', async (t) => {
  const { requests, ask, settled } = await open(t);
  const long = await ask('long', 'approval');
  assert.ok(long.scrolls);
  assert.deepEqual(
    long.text.filter((part) => part.named).map((part) => part.text),
    ['U+202E'],
  );
  await requests.decide(long.id, 'decline');
  await settled();
  const options = await ask('options', 'approval');
  assert.equal(options.title, 'Allow Calendar?');
  assert.deepEqual(
    options.choices.map((choice) => choice.label),
    ['Allow', 'Always allow', 'Do not allow'],
  );
  assert.deepEqual(options.notes, ['Always covers every later thread.']);
  await requests.decide(options.id, 'decline');
  await settled();
  // This client has no place to keep an approval for a project, so it does not offer it.
  const project = await ask('project', 'approval');
  assert.deepEqual(
    project.choices.map((choice) => choice.label),
    ['Allow', 'Do not allow'],
  );
});

test('requests wait in turn; stopping the work takes all of them away', async (t) => {
  const { server, client, serverId, requests, state, ask, settled } = await open(t);
  const first = await ask('command', 'approval');
  server.commands.ask(ID, 'gone');
  await until(state, (value) => value.waiting === 1);
  await requests.decide(first.id, 'accept');
  const { current } = await until(state, (value) => value.current !== null && value.current.id !== first.id);
  assert.equal(current?.open, false);
  assert.equal(state.get().replying, false);

  const composer = client.composer(serverId, ID);
  t.after(composer.state.subscribe(() => {}));
  await until(composer.state, (value) => value.running);
  await composer.stop();
  await settled();
});

test('a message declines what waits, so that the agent reads it', async (t) => {
  const { server, client, serverId, view, ask, settled } = await open(t);
  const composer = client.composer(serverId, ID);
  t.after(composer.state.subscribe(() => {}));
  await ask('command', 'approval');
  await until(composer.state, (value) => value.declines);
  composer.write('Use the other table.');
  await composer.send();
  await settled();
  assert.deepEqual(
    server.commands.received.map((command) => ('decision' in command ? command.decision : command.type)),
    ['decline', 'message.dispatch'],
  );
  assert.equal(composer.state.get().declines, false);
  await until(view.rows, (rows) => rows.some((row) => row.kind === 'user' && row.text === 'Use the other table.'));
});

test('a refused reply keeps the request and says why', async (t) => {
  const { server, requests, state, ask, settled } = await open(t);
  const request = await ask('command', 'approval');
  server.commands.refuseNext();
  await requests.decide(request.id, 'accept');
  assert.deepEqual([state.get().problem, state.get().replying], ['The test server turned this down.', false]);
  await requests.decide(request.id, 'accept');
  await settled();
});

test('answers questions with options and own words, and shows the answer in the thread', async (t) => {
  const { server, view, requests, state, ask, settled } = await open(t);
  const { id, dismissible } = await ask('questions', 'questions');
  assert.equal(dismissible, false);
  const set = () => state.get().current as QuestionSet;
  await requests.answer(id);
  assert.equal(server.commands.received.length, 0, 'not before every question has its answer');

  requests.choose(id, 'place', 'redis');
  requests.choose(id, 'parts', 'Home');
  requests.choose(id, 'parts', 'Search');
  assert.deepEqual(
    set().questions.map(({ options }) => options.filter((option) => option.selected).map((option) => option.label)),
    [['In Redis'], ['Home', 'Search']],
  );
  requests.write(id, 'place', 'On disk');
  assert.equal(set().questions[0]?.own, 'On disk');
  assert.ok(
    set().questions[0]?.options.every((option) => !option.selected),
    'own words replace the option',
  );
  assert.equal(set().complete, true);
  await requests.answer(id);
  await settled();
  assert.deepEqual(lastReply(server).answers, { place: 'On disk', parts: ['Home', 'Search'] });
  await until(view.rows, (rows) =>
    rows.some((row) => row.kind === 'step' && row.step.label === 'You answered: On disk · Home, Search'),
  );
});

test('words of an answer that was not sent go into the message field', async (t) => {
  const { client, serverId, requests, ask, settled } = await open(t);
  const composer = client.composer(serverId, ID);
  t.after(composer.state.subscribe(() => {}));
  composer.write('A message I began.');
  const { id } = await ask('questions', 'questions');
  requests.write(id, 'place', 'On disk');
  requests.choose(id, 'place', 'redis');
  assert.equal(composer.state.get().text, 'A message I began.\n\nOn disk', 'an option replaced them');

  requests.write(id, 'parts', 'Only the first page');
  await until(composer.state, (value) => value.running);
  await composer.stop();
  await settled();
  await until(composer.state, (value) => value.text === 'A message I began.\n\nOn disk\n\nOnly the first page');
});

test('questions that do not hold the work up can be skipped', async (t) => {
  const { server, requests, ask, settled } = await open(t);
  const { id, dismissible } = await ask('message', 'questions');
  assert.equal(dismissible, true);
  await requests.dismiss(id);
  await settled();
  assert.equal(lastReply(server).type, 'thread.user-input.dismiss');
});

test('sends what came while nobody had the thread open', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  addSampleThreads(server.conversations, 0);
  const timeline = server.conversations.timeline(ID);
  type Item = Parameters<Parameters<typeof timeline.follow>[1]>[0];
  let sequence = -1;
  const close = timeline.follow(undefined, (item: Item) => {
    if (item.kind === 'snapshot') sequence = item.snapshotSequence;
  });
  close();
  const id = server.commands.ask(ID, 'command');

  const sent: string[] = [];
  const ask = (item: Item) => {
    if (item.kind !== 'event') return;
    if (item.event.type === 'turn-item.updated' && item.event.payload.type === 'approval_request')
      sent.push(item.event.payload.prompt ?? '');
    else if (item.event.type === 'runtime-request.updated') sent.push(item.event.payload.id);
    else sent.push(item.event.type);
  };
  t.after(timeline.follow(sequence, ask));
  assert.deepEqual(sent, [
    'run.created',
    'message.updated',
    'turn-item.updated',
    'npm run migrate -- --name add_cache_key',
    id,
  ]);
});
