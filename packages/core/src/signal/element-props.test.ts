import { expect, test } from 'vitest';
import { setWritableProp, syncNaturalSize, syncTargetValue } from './element-props.js';
import { TAG_ID } from './style-keys.js';

const size = { naturalWidth: 60, naturalHeight: 40 };

test('the size of a loaded image moves from the payload to the element', () => {
  const el = { id: 1 };
  expect(syncNaturalSize(TAG_ID.Image, 'load', { ...size, other: 1 }, el)).toEqual({ other: 1 });
  expect(el).toEqual({ id: 1, ...size });
});

test('a failed image and one whose host sends no size have the size 0', () => {
  const failed = { ...size };
  expect(syncNaturalSize(TAG_ID.Image, 'error', { error: 'not found' }, failed)).toEqual({ error: 'not found' });
  expect(failed).toEqual({ naturalWidth: 0, naturalHeight: 0 });
  const unknown = {};
  syncNaturalSize(TAG_ID.Image, 'load', {}, unknown);
  expect(unknown).toEqual({ naturalWidth: 0, naturalHeight: 0 });
});

test('no other view and no other event is touched', () => {
  for (const [kind, type] of [
    [TAG_ID.View, 'load'],
    [TAG_ID.Image, 'press'],
  ] as const) {
    const el = {};
    const payload = { ...size };
    expect(syncNaturalSize(kind, type, payload, el)).toBe(payload);
    expect(el).toEqual({});
  }
});

test('an image without an element object still loses the size from its payload', () => {
  expect(syncNaturalSize(TAG_ID.Image, 'load', { ...size }, null)).toEqual({});
});

test('a read-only member stays, and a `value` with its own setter is not written', () => {
  const readOnly = Object.freeze({ checked: false });
  setWritableProp(readOnly, 'checked', true);
  expect(readOnly.checked).toBe(false);
  const calls: unknown[] = [];
  const field = Object.create({
    set value(next: unknown) {
      calls.push(next);
    },
  });
  syncTargetValue(field, 'typed');
  expect(calls).toEqual([]);
});
