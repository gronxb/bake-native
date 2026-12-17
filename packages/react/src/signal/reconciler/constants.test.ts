import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  BUBBLING_EVENTS,
  PASSTHROUGH_ATTR_SET,
  REF_EVENT_MASK,
  extractTextContent,
  float32Equal,
  isFlatTextChildren,
  resolveImageSource,
  toFloat32Array,
  validateHydrationStrategy,
} from './constants.js';

test('isFlatTextChildren and extractTextContent handle primitives, booleans, nullish, nested arrays, and elements', () => {
  assert.equal(isFlatTextChildren(null), true);
  assert.equal(isFlatTextChildren(undefined), true);
  assert.equal(isFlatTextChildren(false), true);
  assert.equal(isFlatTextChildren(true), true);
  assert.equal(isFlatTextChildren('hello'), true);
  assert.equal(isFlatTextChildren(42), true);
  assert.equal(isFlatTextChildren(['a', 1, null, false, ['b', 2]]), true);
  assert.equal(isFlatTextChildren({ $$typeof: Symbol.for('react.element') }), false);
  assert.equal(isFlatTextChildren(['ok', { type: 'span' }]), false);

  assert.equal(extractTextContent(null), '');
  assert.equal(extractTextContent(undefined), '');
  assert.equal(extractTextContent(true), '');
  assert.equal(extractTextContent('hi'), 'hi');
  assert.equal(extractTextContent(0), '0');
  assert.equal(extractTextContent(['Count: ', 5, false, ['!', null]]), 'Count: 5!');
  assert.equal(extractTextContent({}), '');
});

test('toFloat32Array and float32Equal convert and compare float buffers', () => {
  const f32 = new Float32Array([1.5, 2.5]);
  assert.equal(toFloat32Array(f32), f32);

  const fromArr = toFloat32Array([1.5, 2.5]);
  assert.ok(fromArr instanceof Float32Array);
  assert.equal(float32Equal(f32, fromArr), true);

  const fromInt16 = toFloat32Array(new Int16Array([3, 4]));
  assert.deepEqual([...fromInt16], [3, 4]);

  assert.equal(float32Equal(f32, new Float32Array([1.5, 3.5])), false);
  assert.equal(float32Equal(f32, new Float32Array([1.5])), false);
  assert.equal(float32Equal(null, f32), false);
  assert.equal(float32Equal(null, null), true);

  assert.throws(() => toFloat32Array('invalid' as any), /Invalid float buffer prop/);
});

test('resolveImageSource resolves src, string source, and { uri } source in priority order', () => {
  assert.equal(resolveImageSource({ src: 'https://a.test/1.png', source: 'ignored' }), 'https://a.test/1.png');
  assert.equal(resolveImageSource({ source: 'https://a.test/2.png' }), 'https://a.test/2.png');
  assert.equal(resolveImageSource({ source: { uri: 'https://a.test/3.png' } }), 'https://a.test/3.png');
  assert.equal(resolveImageSource({ source: { uri: 123 } }), null);
  assert.equal(resolveImageSource({}), null);
});

test('validateHydrationStrategy accepts valid strategies and rejects invalid ones', () => {
  assert.equal(validateHydrationStrategy('load'), 'load');
  assert.equal(validateHydrationStrategy('idle'), 'idle');
  assert.equal(validateHydrationStrategy('interaction'), 'interaction');
  assert.equal(validateHydrationStrategy('never'), 'never');
  assert.equal(validateHydrationStrategy('after:0'), 'after:0');
  assert.equal(validateHydrationStrategy('after:250'), 'after:250');

  assert.throws(() => validateHydrationStrategy('after:-1'), /Invalid HydrationStrategy/);
  assert.throws(() => validateHydrationStrategy('after:abc'), /Invalid HydrationStrategy/);
  assert.throws(() => validateHydrationStrategy('eager'), /Invalid HydrationStrategy/);
  assert.throws(() => validateHydrationStrategy(null as any), /Invalid HydrationStrategy/);
});

test('attribute, bubbling, and ref-event sets expose expected entries', () => {
  assert.equal(PASSTHROUGH_ATTR_SET.has('data-testid'), true);
  assert.equal(PASSTHROUGH_ATTR_SET.has('cmdk-input'), true);
  assert.equal(BUBBLING_EVENTS.has('keydown'), true);
  assert.equal(BUBBLING_EVENTS.has('scroll'), false);
  assert.ok('click' in REF_EVENT_MASK);
  assert.ok('transitionend' in REF_EVENT_MASK);
});
