import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPropertyWriter } from './properties.js';
import { TAG_ID } from './tags.js';

test('Picker.Item keeps data-value separate from the displayed text', () => {
  let payload;
  const writer = createPropertyWriter(
    { customPayload: (_handle: unknown, json: string) => (payload = JSON.parse(json)) },
    null,
    null,
  );
  const item = (label: string, props: object) => ({
    kind: TAG_ID.Text,
    type: 'bake-text',
    props,
    children: [{ type: '#text', textValue: label }],
  });
  writer.dirtySelects.add({
    handle: 1,
    children: [
      item('English', { 'data-value': 'en' }),
      item('Zero', { value: 0, 'data-value': 'ignored' }),
      item('Empty', { 'data-value': '' }),
      item('Other', {}),
    ],
  });
  writer.flushDirtySelects();
  assert.deepEqual(payload, {
    value: 'en',
    options: [
      { label: 'English', value: 'en' },
      { label: 'Zero', value: '0' },
      { label: 'Empty', value: '' },
      { label: 'Other', value: 'Other' },
    ],
  });
});
