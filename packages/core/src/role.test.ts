import assert from 'node:assert/strict';
import { test } from 'vitest';
import { boxRole, hasNoRole, mapRole } from './role.js';

test('a box takes the role that is written, and none with accessible={false}', () => {
  assert.equal(boxRole({}), undefined);
  assert.equal(boxRole({ accessible: true }), undefined);
  assert.equal(boxRole({ accessible: false }), 'none');
  assert.equal(boxRole({ accessible: false, role: 'link' }), 'link');
  assert.equal(boxRole({ accessible: false, accessibilityRole: 'header' }), 'heading');
  assert.equal(boxRole({ accessibilityRole: 'tab', role: 'link' }), 'tab');
});

test('the names of React Native map to the ones of ARIA', () => {
  assert.deepEqual(['header', 'image', 'adjustable', 'button'].map(mapRole), ['heading', 'img', 'slider', 'button']);
  assert.equal(mapRole(undefined), undefined);
  assert.equal(mapRole(1), undefined);
});

test('presentation is another word for none', () => {
  assert.deepEqual(['none', 'presentation', 'group', 'button', undefined].map(hasNoRole), [
    true,
    true,
    false,
    false,
    false,
  ]);
});
