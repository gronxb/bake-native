// The commands of the thread list, as they change a thread.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandId, ThreadId } from '@t3tools/contracts/baseSchemas';
import * as DateTime from 'effect/DateTime';
import { threadChange } from './thread-changes.ts';

const now = DateTime.makeUnsafe('2026-01-02T03:04:05Z');
const at = { commandId: CommandId.make('one'), threadId: ThreadId.make('cache') };

test('pins and unpins a thread', () => {
  assert.deepEqual(threadChange({ ...at, type: 'thread.pin', orderKey: 'a0' }, now), {
    pinnedAt: now,
    pinOrderKey: 'a0',
  });
  assert.deepEqual(threadChange({ ...at, type: 'thread.unpin' }, now), { pinnedAt: null, pinOrderKey: null });
});

test('settles a thread, which ends its pin, and takes it back', () => {
  assert.deepEqual(threadChange({ ...at, type: 'thread.settle' }, now), {
    settledOverride: 'settled',
    settledAt: now,
    pinnedAt: null,
    pinOrderKey: null,
  });
  assert.equal(threadChange({ ...at, type: 'thread.unsettle', reason: 'user' }, now)?.settledAt, null);
});

test('renames a thread, and leaves other changes of it alone', () => {
  assert.deepEqual(threadChange({ ...at, type: 'thread.metadata.update', title: 'New' }, now), { title: 'New' });
  assert.equal(threadChange({ ...at, type: 'thread.metadata.update', branch: null }, now), null);
  assert.equal(threadChange({ ...at, type: 'thread.unarchive' }, now), null);
});
