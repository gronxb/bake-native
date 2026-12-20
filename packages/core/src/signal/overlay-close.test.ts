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
