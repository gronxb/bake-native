// getComputedStyle on native targets: the core says what `overflow` is. JavaScript adds no value of its own.
import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

const AXES = ['overflow', 'overflowX', 'overflowY'];

function read(answers: Record<string, string>) {
  const host = createMockHost();
  const session = createSignalSession({ ...host, computedStyle: (_: unknown, prop: string) => answers[prop] ?? '' });
  const commands = [
    { op: 'create', id: 1, type: 'View', props: { className: 'box' } },
    { op: 'insert', id: 1, parent: null },
  ];
  session.applyBatch({ commands }, { dispatchEvent() {} }, (id: number) => ({ id }));
  return AXES.map((prop) => session.getComputedStyle(1, prop));
}

test('overflow is what the core answers', () => {
  expect(read({ overflow: 'hidden auto', overflowX: 'hidden', overflowY: 'auto' })).toEqual([
    'hidden auto',
    'hidden',
    'auto',
  ]);
});

test('overflow that the core does not answer is empty, not visible', () => {
  expect(read({})).toEqual(['', '', '']);
});
