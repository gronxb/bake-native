// Messages that wait behind a running turn: a client sees them in order, and Remove takes away only the one it names.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OrchestrationV2ThreadStreamItem } from '@t3tools/contracts/orchestrationV2';
import { addSampleThreads } from './sample.ts';
import { startTestServer } from './server.ts';

test('a queued message waits until it is removed', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  addSampleThreads(server.conversations, 1);
  const act = async (query: string) => assert.equal((await fetch(`${server.url}/test/${query}`)).status, 204);
  const timeline = server.conversations.timeline('cache');
  await act('queue?id=cache&text=First');
  await act('queue?id=cache&text=Second');

  const seen: OrchestrationV2ThreadStreamItem[] = [];
  t.after(timeline.follow(undefined, (item) => seen.push(item)));
  const [snapshot] = seen;
  assert.ok(snapshot?.kind === 'snapshot');
  const { runs, messages } = snapshot.projection;
  const waiting = runs.filter((run) => run.status === 'queued');
  assert.deepEqual(
    waiting.map((run) => messages.find((message) => message.id === run.userMessageId)?.text),
    ['First', 'Second'],
  );
  assert.ok(waiting[0]!.ordinal < waiting[1]!.ordinal);

  assert.equal(timeline.dequeue(waiting[0]!.id), true);
  const last = seen.at(-1);
  assert.ok(last?.kind === 'event' && last.event.type === 'run.updated');
  assert.deepEqual([last.event.payload.id, last.event.payload.status], [waiting[0]!.id, 'cancelled']);
  assert.equal(timeline.dequeue(waiting[0]!.id), false);
});
