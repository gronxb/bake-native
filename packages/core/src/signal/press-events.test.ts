import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

// root └ outer(1) └ inner(2) └ label(3); beside(4) is a sibling of inner.
function setup() {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log: string[] = [];
  const names = ['', 'outer', 'inner', 'label', 'beside'];
  const root = {
    dispatchEvent(lid: number, ev: any) {
      log.push(`${ev.type}@${names[lid % 10]}`);
    },
  };
  const elementFn = (id: number) => ({ id });
  const apply = (commands: any[]) => session.applyBatch({ commands }, root, elementFn);
  const commands: any[] = [];
  for (const [id, parent] of [
    [1, null],
    [2, 1],
    [3, 2],
    [4, 1],
  ]) {
    commands.push({ op: 'create', id, type: 'View', props: {} }, { op: 'insert', id, parent });
    if (id === 3) continue;
    commands.push({ op: 'event', id, type: 'pressin', listener: { id: id! + 10 } });
    commands.push({ op: 'event', id, type: 'pressout', listener: { id: id! + 20 } });
  }
  apply(commands);
  const send = (type: string, id: number, heldMs = 0, extra: any = { pageX: 1, pageY: 2 }) =>
    session.dispatchFromNative(root, elementFn, null, bn.key(session.nodes.get(id).handle), type, heldMs, extra);
  return { session, apply, send, elementFn, take: () => log.splice(0) };
}

test('every listening node around the press hears it once, from the inside out', () => {
  const { send, take } = setup();
  assert.equal(send('pressin', 2), 1);
  assert.equal(send('pressout', 2), 1);
  assert.deepEqual(take(), ['pressin@inner', 'pressin@outer', 'pressout@inner', 'pressout@outer']);
  assert.equal(send('pressout', 2), 0, 'an end without a start reaches no one');
  assert.deepEqual(take(), []);
});

test('a second press ends the first one before it starts', () => {
  const { send, take } = setup();
  send('pressin', 2);
  send('pressin', 4);
  assert.deepEqual(take(), [
    'pressin@inner',
    'pressin@outer',
    'pressout@inner',
    'pressout@outer',
    'pressin@beside',
    'pressin@outer',
  ]);
});

test('a disabled node hears no start, and one disabled while pressed still hears the end', () => {
  const { apply, send, take } = setup();
  apply([{ op: 'update', id: 2, props: { disabled: true }, previous: {} }]);
  send('pressin', 2);
  send('pressout', 2);
  assert.deepEqual(take(), ['pressin@outer', 'pressout@outer']);
  send('pressin', 1);
  apply([{ op: 'update', id: 1, props: { disabled: true }, previous: {} }]);
  send('pressout', 1);
  assert.deepEqual(take(), ['pressin@outer', 'pressout@outer']);
});

test('a node that is gone hears nothing, the ones around it still hear the end', () => {
  const { apply, send, take } = setup();
  send('pressin', 2);
  take();
  apply([
    { op: 'remove', id: 2, parent: 1 },
    { op: 'destroy', id: 2 },
  ]);
  send('pressout', 1);
  assert.deepEqual(take(), ['pressout@outer']);
});

test('the event says where the finger is and how long it was down', () => {
  const { session, send, take } = setup();
  const seen: any[] = [];
  session.registerRefListener(2, 'pressin', (event: any) => seen.push(event));
  send('pressin', 2, 100, { pageX: 7, pageY: 9 });
  take();
  assert.equal(seen.length, 1, 'plain JavaScript listens with addEventListener');
  assert.deepEqual([seen[0].type, seen[0].heldMs, seen[0].pageX, seen[0].pageY], ['pressin', 100, 7, 9]);
});

// root └ page(1) └ list(2) └ slot(3) └ button(4). Row 7 replaces row 0 in the slot while its press shows.
test('a list slot that shows another row ends the press for the nodes around the list only', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log: string[] = [];
  const names = ['', 'page', 'list', 'slot', 'button'];
  const root = { dispatchEvent: (id: number, ev: any) => void (id < 100 && log.push(`${ev.type}@${names[id % 10]}`)) };
  const elementFn = (id: number) => ({ id });
  const commands: any[] = [];
  for (const [id, type] of [
    [1, 'View'],
    [2, 'List'],
    [3, 'View'],
    [4, 'View'],
  ] as const) {
    commands.push({ op: 'create', id, type, props: {} }, { op: 'insert', id, parent: id === 1 ? null : id - 1 });
  }
  for (const id of [1, 4]) {
    commands.push({ op: 'event', id, type: 'pressin', listener: { id: id + 10 } });
    commands.push({ op: 'event', id, type: 'pressout', listener: { id: id + 20 } });
  }
  commands.push({ op: 'event', id: 2, type: 'bind', listener: { id: 100 } });
  session.applyBatch({ commands }, root, elementFn);
  const send = (type: string, id: number, value = 0) =>
    session.dispatchFromNative(root, elementFn, null, bn.key(session.nodes.get(id).handle), type, value, null);

  send('bind', 2, 0);
  send('pressin', 4);
  assert.deepEqual(log.splice(0), ['pressin@button', 'pressin@page']);
  send('bind', 2, 7);
  send('pressout', 4);
  assert.deepEqual(log.splice(0), ['pressout@page'], 'row 7 was never pressed');
  // The slot is free for the next press.
  send('pressin', 4);
  send('pressout', 4);
  assert.deepEqual(log, ['pressin@button', 'pressin@page', 'pressout@button', 'pressout@page']);
});
