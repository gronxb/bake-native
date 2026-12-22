// @bake-native/octane transform values and transform-only update classification.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createBatchWriter } from './batch-wire.js';
import { Transform, transform, isTransformOnlyUpdate, transformText } from './transform.js';

test('the steps of a transform are its CSS text', () => {
  assert.equal(transformText([]), 'none');
  assert.equal(
    transformText([{ translateX: 1 }, { translateY: '50%' }, { rotate: 45 }, { skewX: '1rad' }, { scale: 0 }]),
    'translateX(1px) translateY(50%) rotate(45deg) skewX(1rad) scale(0)',
  );
  // Native draws no step without a value and none with a name it does not know.
  assert.equal(transformText([{ scale: null }, { perspective: 100 }, { scaleX: 2, scaleY: undefined }]), 'scaleX(2)');
});

test('a numeric transform is its CSS text', () => {
  assert.equal(String(transform()), 'none');
  const t = transform().translate(12.5, -40).rotate(30).scale(0.8);
  assert.ok(t instanceof Transform);
  assert.equal(String(t), 'translate(12.5px, -40px) rotate(30deg) scale(0.8)');
  assert.equal('' + t, String(t), 'what Octane writes into a web style');
  assert.equal(JSON.stringify({ transform: t }), '{"transform":"translate(12.5px, -40px) rotate(30deg) scale(0.8)"}');
  assert.equal(String(transform().scale(2, 3).translate(1)), 'scale(2, 3) translate(1px, 0px)');
  assert.equal(String(transform().translate(-0, 1e-7)), 'translate(0px, 1e-7px)');
});

test('a transform-only update: only style.transform changed, to a string or a numeric transform', () => {
  const a = { class: 'cell', style: { width: '7px', transform: 'translate(1px, 2px)' } };
  const t = transform().translate(3, 4);
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', style: { width: '7px', transform: t } }), true);
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', style: { width: '7px', transform: 'scale(2)' } }), true);
  // Anything else changed, added or removed; no transform before; the same value; not a transform.
  assert.equal(isTransformOnlyUpdate(a, { class: 'other', style: { width: '7px', transform: t } }), false);
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', style: { width: '8px', transform: t } }), false);
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', style: { transform: t } }), false);
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', title: 'x', style: { width: '7px', transform: t } }), false);
  assert.equal(
    isTransformOnlyUpdate(a, { class: 'cell', style: { width: '7px', height: undefined, transform: t } }),
    false,
  );
  assert.equal(
    isTransformOnlyUpdate(
      { class: 'cell', style: { width: '7px' } },
      { class: 'cell', style: { width: '7px', transform: t } },
    ),
    false,
  );
  assert.equal(
    isTransformOnlyUpdate(a, { class: 'cell', style: { width: '7px', transform: 'translate(1px, 2px)' } }),
    false,
  );
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', style: { width: '7px', transform: 5 } }), false);
  assert.equal(isTransformOnlyUpdate(a, { class: 'cell', style: 'transform: none' }), false);
  assert.equal(isTransformOnlyUpdate(null, a), false);
});

/** The bytes of one batch of `commands` from a writer that marks `marked` props as transform-only. */
function encode(commands, marked) {
  const record = { op: 'set-transform', id: 0, transform: '' };
  const w = createBatchWriter({
    'set-transform'(c) {
      const t = marked.get(c.props);
      if (t === undefined) return undefined;
      record.id = c.id;
      record.transform = t;
      return record;
    },
  });
  return [...new Uint8Array(w.encode({ renderer: 'native', version: 1, commands }))];
}

const f64 = (v) => [...new Uint8Array(new Float64Array([v]).buffer)];
const at = (bytes, seq) => bytes.findIndex((_, i) => seq.every((b, j) => bytes[i + j] === b));

test('a marked update goes as set-transform: its numbers, or its text', () => {
  const t = transform().translate(12.5, 40).rotate(30);
  const props = { class: 'cell', style: { width: '7px', transform: t } };
  const update = [{ op: 'update', id: 7, props }];
  const plain = encode(update, new WeakMap());
  const numbers = encode(update, new WeakMap([[props, t]]));
  // op 13, id 7, 2 functions: translate(12.5, 40), rotate(30, 0).
  assert.ok(at(numbers, [13, 7, 2, 1, ...f64(12.5), ...f64(40), 3, ...f64(30), ...f64(0)]) > 0, String(numbers));
  assert.ok(numbers.length < plain.length);
  assert.equal(at(plain, [13, 7]), -1);
  // A string, and a numeric transform JS prints with an exponent: uv 0, then the text.
  const text = encode(update, new WeakMap([[props, 'scale(2)']]));
  assert.ok(at(text, [13, 7, 0, ...Buffer.from('scale(2)')].slice(0, 3)) > 0);
  assert.ok(at(text, [...Buffer.from('scale(2)')]) > 0);
  const tiny = transform().translate(1e-7, 0);
  const exp = encode(update, new WeakMap([[props, tiny]]));
  assert.ok(at(exp, [13, 7, 0]) > 0);
  assert.ok(at(exp, [...Buffer.from('translate(1e-7px, 0px)')]) > 0);
});
