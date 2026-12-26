// Writing into a thread, over real HTTP and WebSocket, in Node.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { startClient } from '../src/connection/client.ts';
import type { TimelineRow } from '../src/state/timeline.ts';
import { memoryHost } from './memory-host.ts';
import { addSampleThreads } from './sample.ts';
import { startTestServer } from './server.ts';
import { until } from './until.ts';

const ID = 'cache';

async function open(t: TestContext) {
  const server = await startTestServer();
  t.after(() => server.close());
  server.commands.pace = 5;
  addSampleThreads(server.conversations, 0);
  const client = await startClient(memoryHost());
  t.after(() => client.close());
  const serverId = await client.pair(server.pairingUrl);
  await until(client.threads, (sections) => sections.length > 0);
  const view = client.thread(serverId, ID);
  const composer = client.composer(serverId, ID);
  // The screen follows both.
  t.after(view.rows.subscribe(() => {}));
  t.after(composer.state.subscribe(() => {}));
  t.after(composer.models.subscribe(() => {}));
  await until(composer.models, (models) => models.length > 0);
  await until(view.status, (status) => status.phase === 'live');
  return { server, view, composer, state: composer.state };
}
const said = (rows: readonly TimelineRow[]) => rows.flatMap((row) => (row.kind === 'user' ? [row.text] : []));
const sentTexts = (server: { commands: { received: readonly { type: string }[] } }) =>
  server.commands.received.flatMap((command) => ('text' in command ? [command.text] : []));

test('sends, adds to the running work, and stops', async (t) => {
  const { server, view, composer, state } = await open(t);
  server.commands.pace = 40;
  composer.write('  \n ');
  await composer.send();
  assert.equal(server.commands.received.length, 0, 'nothing to send');

  composer.write('  Explain it.\n');
  const sending = composer.send();
  assert.deepEqual([state.get().text, state.get().sending], ['', 'Explain it.']);
  void composer.send(); // a second press sends nothing
  await sending;
  assert.equal(state.get().sending, null);
  await until(state, (value) => value.running);
  await until(view.rows, (rows) => rows.some((row) => row.kind === 'answer' && row.text.length > 40));

  composer.write('And shorter.');
  await composer.send();
  await until(view.rows, (rows) => said(rows).length === 2);
  assert.deepEqual(said(view.rows.get()), ['Explain it.', 'And shorter.']);
  assert.deepEqual(sentTexts(server), ['Explain it.', 'And shorter.']);

  await composer.stop();
  await until(state, (value) => !value.running && !value.stopping);
  await until(view.rows, (rows) => rows.at(-1)?.kind === 'notice');
});

test('a refused message goes back into the field, above what was typed meanwhile', async (t) => {
  const { server, view, composer, state } = await open(t);
  server.commands.refuseNext();
  composer.write('First try.');
  const sending = composer.send();
  composer.write('More.');
  await sending;
  assert.deepEqual(
    [state.get().text, state.get().problem, state.get().sending],
    ['First try.\n\nMore.', 'The test server turned this down.', null],
  );
  composer.write('First try.');
  assert.equal(state.get().problem, null);
  await composer.send();
  await until(view.rows, (rows) => said(rows).includes('First try.'));
  const ids = server.commands.received.map((command) => command.commandId);
  assert.equal(new Set(ids).size, 2, 'a refused id is not used again');
});

test('a message whose reply was lost arrives once', async (t) => {
  const { server, view, composer, state } = await open(t);
  server.commands.loseNextReply();
  composer.write('Only once.');
  await composer.send();
  assert.deepEqual([state.get().text, state.get().problem], ['', null]);
  assert.equal(server.commands.received.length, 2, 'it was sent again');
  await until(view.rows, (rows) => said(rows).length > 0);
  assert.deepEqual(said(view.rows.get()), ['Only once.']);
});

test('chooses a model: at once for the same provider, with the next message for another', async (t) => {
  const { server, composer, state } = await open(t);
  assert.deepEqual(
    composer.models.get().map((model) => `${model.provider}, ${model.name}`),
    ['First provider, Model A', 'First provider, Model B', 'Second provider, Model C'],
  );
  assert.equal(state.get().model?.name, 'Model A');
  await composer.chooseModel('codex:model-b');
  await until(state, (value) => value.model?.name === 'Model B');
  assert.equal(server.conversations.threads.get(ID)?.modelSelection.model, 'model-b');

  await composer.chooseModel('second:model-c');
  assert.equal(state.get().model?.name, 'Model C');
  assert.equal(server.conversations.threads.get(ID)?.modelSelection.model, 'model-b', 'not before a message');
  composer.write('With the other model.');
  await composer.send();
  await until(state, (value) => value.model?.name === 'Model C');
  assert.equal(server.conversations.threads.get(ID)?.modelSelection.model, 'model-c');

  server.commands.refuseNext();
  await composer.chooseModel('codex:gpt-5.4');
  await composer.chooseModel('second:model-c');
  assert.equal(state.get().model?.name, 'Model C');
});
