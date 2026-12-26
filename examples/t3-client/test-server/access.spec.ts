// "Sharing & access" of the app waits for this answer, over a real WebSocket.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuthAccessStreamEvent } from '@t3tools/contracts/auth';
import * as Schema from 'effect/Schema';
import { WebSocket } from 'ws';
import { startTestServer } from './server.ts';

test('says which clients have access', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const socket = new WebSocket(server.url.replace('http', 'ws'));
  t.after(() => socket.close());
  await new Promise((resolve) => socket.once('open', resolve));
  const answer = new Promise<{ _tag: string; requestId: string; values: unknown[] }>((resolve, reject) => {
    socket.once('message', (data) => resolve(JSON.parse(String(data))));
    setTimeout(() => reject(new Error('The test server does not answer subscribeAuthAccess.')), 2000).unref();
  });
  socket.send(JSON.stringify({ _tag: 'Request', id: '1', tag: 'subscribeAuthAccess', payload: {}, headers: [] }));

  const { _tag, requestId, values } = await answer;
  assert.deepEqual([_tag, requestId], ['Chunk', '1']);
  const event = Schema.decodeUnknownSync(Schema.toCodecJson(AuthAccessStreamEvent))(values[0]);
  assert.equal(event.type, 'snapshot');
  assert.deepEqual(
    event.type === 'snapshot' && event.payload.clientSessions.map(({ client, current }) => [client.label, current]),
    [
      ['This client', true],
      ['Desk computer', false],
    ],
  );
});
