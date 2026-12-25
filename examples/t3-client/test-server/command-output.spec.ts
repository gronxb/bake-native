// The output of a command, asked for as a client does when a person opens its row.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Deferred from 'effect/Deferred';
import { serveCommandOutput } from './command-output.ts';
import type { Conversations } from './conversations.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

type Handler = NonNullable<Parameters<FakeHost['setRpcHandler']>[1]>;

test('sends the whole output of the asked command, and nothing for another item', async () => {
  let handler: Handler | undefined;
  const host = { setRpcHandler: (_tag: string, given: Handler) => (handler = given) } as unknown as FakeHost;
  const items = [
    { id: 'one', type: 'command_execution', output: 'ok 1\nok 2' },
    { id: 'two', type: 'reasoning' },
  ];
  serveCommandOutput(host, { timeline: () => ({ items }) } as unknown as Conversations);

  const ask = async (itemId: string) => {
    const sent: unknown[] = [];
    const interrupted = Effect.runSync(Deferred.make<void>());
    const fiber = Effect.runFork(
      handler!({
        socket: { sendChunk: (_id: string, values: readonly unknown[]) => sent.push(...values) },
        request: { id: '1', payload: { threadId: 'cache', itemId } },
        interrupted,
      } as unknown as Parameters<Handler>[0]) as Effect.Effect<unknown>,
    );
    await Effect.runPromise(Deferred.succeed(interrupted, undefined));
    await Effect.runPromise(Fiber.join(fiber));
    return sent;
  };
  assert.deepEqual(await ask('one'), [{ kind: 'replace', text: 'ok 1\nok 2', truncated: false, running: false }]);
  assert.deepEqual(await ask('two'), [{ kind: 'replace', text: '', truncated: false, running: false }]);
});
