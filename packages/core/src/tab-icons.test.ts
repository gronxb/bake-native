import assert from 'node:assert/strict';
import { test } from 'vitest';
import { badgeText } from './tab-icons.js';

test('a badge is drawn for every value but none and the empty string', () => {
  assert.equal(badgeText(undefined), undefined);
  assert.equal(badgeText(null), undefined);
  assert.equal(badgeText(''), undefined);
  assert.equal(badgeText(0), '0');
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText('new'), 'new');
});
