import { expect, test } from 'vitest';
import { refuseStyleSource } from './style-source.js';

const signal = { subscribe() {}, get: () => 1 };

test.each([
  ['a whole style', signal, undefined, /^style is a signal/],
  ['a value', signal, 'opacity', /^Style "opacity" is a signal/],
  ['a part of a value', { width: signal }, 'shadowOffset', /^Style "shadowOffset" is a signal/],
  ['a step of a transform', [{ translateX: 1 }, { rotate: signal }], 'transform', /^Style "transform" is a signal/],
])('%s that is a signal throws', (_, value, name, message) => {
  expect(() => refuseStyleSource(value, name)).toThrow(message);
});

test('plain values pass, one that contains itself too', () => {
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  for (const value of [null, undefined, 1, 'red', [{ translateX: 1 }], { width: 1 }, cyclic]) {
    expect(() => refuseStyleSource(value, 'transform')).not.toThrow();
  }
});
