import { expect, test } from 'vitest';
import { classifyEvent } from './event-names.js';

test('a listener prop names its DOM event', () => {
  expect(classifyEvent('onScroll')).toEqual({ type: 'scroll', priority: 'discrete' });
  expect(classifyEvent('onPointerDown')).toEqual({ type: 'pointerdown', priority: 'discrete' });
  expect(classifyEvent('onPress')?.type).toBe('click');
  expect(classifyEvent('onDoubleClick')?.type).toBe('dblclick');
});

test('other props are no listeners', () => {
  for (const name of ['style', 'on', 'once', 'online', 'ONPRESS']) expect(classifyEvent(name)).toBeNull();
});
