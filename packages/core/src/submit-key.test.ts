import assert from 'node:assert/strict';
import { test } from 'vitest';
import { isSubmitKey, submitOnKey } from './submit-key.js';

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

function keydown(init: { key: string; keyCode: number; isComposing?: boolean }, value = 'Ada') {
  const e = {
    ...init,
    defaultPrevented: false,
    currentTarget: { value },
    preventDefault() {
      e.defaultPrevented = true;
    },
  };
  return e;
}

test('a submitting Enter is consumed, so its keypress cannot click what the submit focuses', () => {
  const texts: string[] = [];
  const e = keydown({ key: 'Enter', keyCode: 13 });
  assert.equal(
    submitOnKey(e, (text) => texts.push(text)),
    true,
  );
  assert.deepEqual(texts, ['Ada']);
  assert.equal(e.defaultPrevented, true);
});

test('a key that does not submit keeps its default and submits nothing', () => {
  const texts: string[] = [];
  for (const e of [keydown({ key: 'a', keyCode: 65 }), keydown({ key: 'Enter', keyCode: 229 })]) {
    assert.equal(
      submitOnKey(e, (text) => texts.push(text)),
      false,
    );
    assert.equal(e.defaultPrevented, false);
  }
  assert.deepEqual(texts, []);
});
