import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

test('transitionend preserves each longhand name and shortened elapsed time', () => {
  const session = createSignalSession(createMockHost());
  const root = { dispatchEvent() {} };
  const element = { id: 1 };
  const lookup = () => element;
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    root,
    lookup,
  );
  const seen: [string, number][] = [];
  session.setRefListenerRunner((_id, key, event) => {
    if (key === 'transitionend') seen.push([event.nativeEvent.propertyName, event.nativeEvent.elapsedTime]);
  });
  session.registerRefListener(1, 'transitionend', null);
  const names = ['translate', 'rotate', 'scale', 'border-top-color', 'box-shadow', 'outline-color'];
  for (const name of names) {
    session.dispatchFromNative(root, lookup, null, session.keyForId(1), 'transitionend', 400, name);
  }
  assert.deepEqual(
    seen,
    names.map((name) => [name, 0.4]),
  );
});
