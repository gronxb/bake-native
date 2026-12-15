import assert from 'node:assert/strict';
import { test } from 'vitest';
import { isSubmitKey } from './submit-key.js';

test('Enter submits a single-line field', () => {
  assert.equal(isSubmitKey({ key: 'Enter', keyCode: 13 }), true);
});

test('the Enter that ends an IME composition does not submit', () => {
  assert.equal(isSubmitKey({ key: 'Enter', keyCode: 13, isComposing: true }), false);
  assert.equal(isSubmitKey({ key: 'Enter', keyCode: 229 }), false);
});

test('another key, or an Enter the app prevented, does not submit', () => {
  assert.equal(isSubmitKey({ key: 'a', keyCode: 65 }), false);
  assert.equal(isSubmitKey({ key: 'Enter', keyCode: 13, defaultPrevented: true }), false);
  assert.equal(isSubmitKey(undefined), false);
});
