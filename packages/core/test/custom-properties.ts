import values from './custom-property-values.json' with { type: 'json' };

// Chromium 159.0.8154.6, React DOM 19.3.1. Render a fresh div with style={{ '--X': value }}
// using flushSync, then read style.length and style.getPropertyValue('--X'). null means
// absent. The last column records the narrower engine subset, shared with the Rust lint test.
export const tokens = values as [string, string | null, boolean][];
export const customProperties: [unknown, string | null, boolean][] = [
  ...tokens,
  ['  ', '', false],
  ['/* x */', '', false],
  ['"bad\nstring"', null, false],
  ['a;b', null, false],
  ['blue /* ! */', 'blue', true],
  [0, '0', true],
  [-0, '0', true],
  [1e100, '1e+100', true],
  [NaN, 'NaN', false],
  [Infinity, 'Infinity', false],
  [{}, '[object Object]', false],
  [() => {}, '()=>{}', false],
  ...[undefined, null, false, true, ''].map((value): [unknown, null, boolean] => [value, null, true]),
];
