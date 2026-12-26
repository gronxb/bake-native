import assert from 'node:assert/strict';
import { test } from 'vitest';
import { onReaderInput } from './web-list-reader.js';

test('a wheel, a touch and the keys that scroll are inputs of the reader, until the List stops listening', () => {
  const node = new EventTarget();
  let heard = 0;
  const stop = onReaderInput(node, () => heard++);
  const send = (type: string, key?: string) => {
    heard = 0;
    node.dispatchEvent(Object.assign(new Event(type), { key }));
    return heard;
  };
  for (const type of ['wheel', 'pointerdown', 'touchstart']) assert.equal(send(type), 1, type);
  for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
    assert.equal(send('keydown', key), 1, key);
  for (const key of ['a', 'Tab', 'Enter', 'ArrowLeft', 'Shift']) assert.equal(send('keydown', key), 0, key);
  assert.equal(send('scroll'), 0);
  stop();
  assert.equal(send('wheel') + send('keydown', 'End'), 0);
});
