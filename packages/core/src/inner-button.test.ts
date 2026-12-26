import assert from 'node:assert/strict';
import { test } from 'vitest';
import { pressIsTaken } from './inner-button.js';

test('a press event that names no element is not taken by another button', () => {
  // An app's own test calls a handler with an event it made itself.
  for (const event of [{}, { target: null, currentTarget: null }, undefined]) assert.equal(pressIsTaken(event), false);
});
