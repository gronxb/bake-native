import assert from 'node:assert/strict';
import { test } from 'vitest';
import { runSingleProbe } from '../src/build-prefetch-vm.ts';
import { previewCommit } from '../src/build-preview.ts';

// Shared chunks can execute before the renderer installs the optional Fetch bundle.
const code = `
  const encoder = new TextEncoder();
  const bytes = encoder.encode('A\\uD83D\\uDE80\\uD800');
  if (!(bytes instanceof Uint8Array) || String(bytes) !== '65,240,159,154,128,239,191,189')
    throw Error('wrong bytes or realm');
  if (encoder.encoding !== 'utf-8' || encoder.encode().length) throw Error('wrong defaults');
  const decoder = new TextDecoder();
  const first = decoder.decode(bytes.subarray(0, 2), { stream: true });
  if (first !== 'A' || decoder.decode(bytes.subarray(2)) !== '\\uD83D\\uDE80\\uFFFD')
    throw Error('decoder lost a split code point');
`;

test('preview evaluates module-scope codecs before the renderer loads', () => {
  const preview = previewCommit(code, 'entry.js', '', 'windows', true);
  assert.equal(preview.loadError, undefined);
});

test('prefetch evaluates module-scope codecs in its own realm', async () => {
  const probe = await runSingleProbe({
    code,
    css: '',
    target: 'android',
    viewport: [393, 852],
    screenParams: {},
    propValues: {},
    storageValues: {},
    clockMs: 1,
    randVal: 0.5,
    uuidVal: 'probe',
    randByte: 1,
  });
  assert.equal(probe.error, undefined);
});

test('the preview keeps encoding errors and prototypes local between passes', () => {
  const source = `
    if ('changed' in TextEncoder.prototype) throw Error('prototype leaked');
    TextEncoder.prototype.changed = true;
    const bytes = new Uint8Array(4);
    const progress = new TextEncoder().encodeInto('a\\uD83D\\uDE80', bytes);
    if (!(progress instanceof Object) || progress.read !== 1 || progress.written !== 1)
      throw Error('partial character written');
    const decoded = new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array([239,187,191,65]));
    if (decoded !== '\\uFEFFA') throw Error('BOM lost');
    function rejects(fn, type) {
      try { fn(); } catch (error) { if (error instanceof type) return; throw error; }
      throw Error('expected error');
    }
    rejects(() => new TextEncoder().encode(Symbol()), TypeError);
    rejects(() => new TextEncoder().encodeInto(Symbol(), bytes), TypeError);
    if (new TextEncoder().encodeInto(12, bytes).written !== 2) throw Error('numeric input');
    if (Object.keys(globalThis).includes('TextDecoder')) throw Error('enumerable codec');
    rejects(() => new TextEncoder().encodeInto('a', new Proxy(bytes, {})), TypeError);
    const sentinel = new Error('getter');
    for (const destination of [bytes, {}]) {
      try {
        new TextEncoder().encodeInto({ toString() { throw sentinel; } }, destination);
        throw Error('ignored coercion');
      } catch (error) { if (error !== sentinel) throw error; }
    }
    try {
      new TextDecoder('utf-8', { get fatal() { throw sentinel; } });
      throw Error('ignored getter');
    } catch (error) { if (error !== sentinel) throw error; }
    rejects(() => new TextDecoder('bad-label'), RangeError);
    rejects(() => new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([255])), TypeError);
  `;
  for (const baking of [true, false]) {
    assert.equal(previewCommit(source, 'entry.js', '', 'ios', baking).loadError, undefined);
  }
});
