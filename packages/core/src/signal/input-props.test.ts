import assert from 'node:assert/strict';
import { test } from 'vitest';
import { applyInputPropsPayload } from './input-props.js';
import { TAG_ID } from './tags.js';

function control(kind) {
  const writes = [];
  const attrs = new Map();
  const bn = {
    customPayload: (_, value) => writes.push(JSON.parse(value)),
    attr: (_, key, value) => attrs.set(key, value),
  };
  const node = { handle: {}, kind };
  return {
    writes,
    attrs,
    apply(props, initial = true) {
      applyInputPropsPayload(bn, node, props, initial);
      return writes.at(-1);
    },
  };
}

test('input payloads skip non-controls and deduplicate repeated slider and field values', () => {
  for (const kind of [TAG_ID.View, TAG_ID.Slider, TAG_ID.TextInput]) {
    const { writes, apply } = control(kind);
    apply({ value: 4 });
    apply({ value: 4 }, false);
    assert.equal(writes.length, kind === TAG_ID.View ? 0 : 1);
  }
});

test('Slider computes defaults, initial defaultValue, and step', () => {
  const { apply: buildRangePayload } = control(TAG_ID.Slider);
  assert.deepEqual(buildRangePayload({}, true), { min: 0, max: 1, value: 0 });
  assert.deepEqual(buildRangePayload({ min: 10, max: 50, defaultValue: 25, step: 5 }, true), {
    min: 10,
    max: 50,
    value: 25,
    step: 5,
  });
  // On updates (isInitial = false), defaultValue is ignored in favor of min when value is omitted
  assert.deepEqual(buildRangePayload({ min: 10, max: 50, defaultValue: 25 }, false), {
    min: 10,
    max: 50,
    value: 10,
  });
});

test('TextInput infers keyboardType, secureTextEntry, spellCheck, and lowercase HTML aliases', () => {
  const { attrs, apply } = control(TAG_ID.TextInput);
  const pw = apply({
    type: 'password',
    placeholder: 'Secret',
    defaultValue: 'abc',
    maxLength: '12',
    readOnly: true,
    enterkeyhint: 'done',
    autocapitalize: 'none',
    autocorrect: 'off',
    spellcheck: 'false',
    autocomplete: 'current-password',
  });
  assert.equal(attrs.get('secureTextEntry'), 'true');
  assert.deepEqual(pw, {
    placeholder: 'Secret',
    value: 'abc',
    defaultValue: 'abc',
    secureTextEntry: true,
    type: 'password',
    readOnly: true,
    maxLength: 12,
    enterKeyHint: 'done',
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
    autoComplete: 'current-password',
    returnKeyType: 'done',
  });

  assert.equal(apply({ type: 'email' }).keyboardType, 'email-address');
  assert.equal(apply({ inputmode: 'numeric' }).keyboardType, 'number-pad');
  assert.equal(apply({ inputMode: 'decimal' }).keyboardType, 'decimal-pad');
  assert.equal(apply({ type: 'tel' }).keyboardType, 'phone-pad');
  assert.equal(apply({ type: 'url' }).keyboardType, 'url');
  assert.equal(apply({ type: 'email', keyboardType: 'ascii-capable' }).keyboardType, 'ascii-capable');
});
