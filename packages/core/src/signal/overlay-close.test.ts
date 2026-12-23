import { expect, test } from 'vitest';
import { BackHandler } from '../platform.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

test('Back tracks level changes and detach before persistent subscriptions', () => {
  const session = createSignalSession(createMockHost());
  const calls: number[] = [];
  const root = { dispatchEvent: (id: number) => calls.push(id) };
  const element = (id: number) => ({ id });
  const send = (...commands: object[]) => session.applyBatch({ commands }, root, element);
  const back = () => session.dispatchFromNative(root, element, null, 0, 'closerequest', 0, '');
  const sub = BackHandler.addEventListener('hardwareBackPress', () => {
    calls.push(0);
    return false;
  });
  const props = (level: number) => ({ visible: true, 'data-bake-level': String(level) });
  try {
    for (const id of [2, 1])
      send(
        { op: 'create', id, type: 'bake-modal', props: props(id) },
        { op: 'insert', id, parent: null },
        { op: 'event', id, type: 'requestclose', listener: { id } },
      );
    expect(back()).toBe(1);
    send({ op: 'update', id: 1, props: props(2) });
    expect(back()).toBe(1);
    send({ op: 'update', id: 1, props: { ...props(2), 'data-bake-pass': 'true' } });
    expect(back()).toBe(1);
    send({ op: 'remove', id: 2 });
    expect(back()).toBe(0);
    expect(back()).toBe(0);
    expect(calls).toEqual([2, 1, 2, 0, 0]);
  } finally {
    sub.remove();
    session.dispose();
  }
});

test('a dialog that is removed and destroyed in one batch leaves Back and Escape to the dialog below', () => {
  // In the page itself, and in a row that goes away with it. The hosts send both keys as `closerequest`.
  for (const parent of [null, 3]) {
    const session = createSignalSession(createMockHost());
    const calls: number[] = [];
    const root = { dispatchEvent: (id: number) => calls.push(id) };
    const element = (id: number) => ({ id });
    const send = (...commands: object[]) => session.applyBatch({ commands }, root, element);
    const close = () => session.dispatchFromNative(root, element, null, 0, 'closerequest', 0, '');
    send({ op: 'create', id: 3, type: 'View', props: {} }, { op: 'insert', id: 3, parent: null });
    for (const [id, under] of [
      [1, null],
      [2, parent],
    ])
      send(
        { op: 'create', id, type: 'bake-modal', props: { visible: true } },
        { op: 'insert', id, parent: under },
        { op: 'event', id, type: 'requestclose', listener: { id } },
      );
    close();
    const row = parent ?? 2;
    send({ op: 'remove', id: row, parent: null }, ...new Set([row, 2]).values().map((id) => ({ op: 'destroy', id })));
    expect(session.closeStack.map((entry) => entry.id)).toEqual([1]);
    expect(close()).toBe(1);
    expect(calls).toEqual([2, 1]);
    session.dispose();
  }
});
