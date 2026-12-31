import assert from 'node:assert/strict';
import { test } from 'vitest';
import { withInlineCssCheck } from './preview-inline-css.ts';

const render = (styles: string[], runs: string[][]) => (lint: (css: string) => string | null) => {
  runs.push(styles);
  const message = styles.map(lint).find((found) => found !== null);
  return message ?? 'rendered';
};

test('a first screen with supported styles is evaluated once, and its declarations are checked together', () => {
  const runs: string[][] = [];
  const asked: string[][] = [];
  const result = withInlineCssCheck(render(['width: 8px', 'top: auto', 'width: 8px'], runs), (css) => {
    asked.push(css);
    return new Map();
  });
  assert.equal(result, 'rendered');
  assert.equal(runs.length, 1);
  assert.deepEqual(asked, [['width: 8px', 'top: auto']]);
});

test('a refused declaration is reported where the second evaluation meets it', () => {
  const runs: string[][] = [];
  const refused = new Map([['width: 8foo', 'not supported']]);
  assert.equal(
    withInlineCssCheck(render(['top: auto', 'width: 8foo'], runs), () => refused),
    'not supported',
  );
  assert.equal(runs.length, 2);
});

test('a first screen without styles does not start the checker', () => {
  assert.equal(
    withInlineCssCheck(render([], []), () => assert.fail('asked')),
    'rendered',
  );
});
