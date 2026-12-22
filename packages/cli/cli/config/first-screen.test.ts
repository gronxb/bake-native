import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseFirstScreen } from './first-screen.ts';
import { ConfigError } from './types.ts';

const parse = (value: unknown) =>
  parseFirstScreen(value, 'firstScreen', '', (_where, what): never => {
    throw new ConfigError(what);
  });

test("firstScreen is 'empty', 'empty' for some platforms, or left out", () => {
  for (const value of [undefined, 'empty', { android: 'empty' }, { ios: 'empty', mac: 'empty', windows: 'empty' }])
    assert.equal(parse(value), value);
  for (const value of [null, false, 'none', {}, ['android']])
    assert.throws(() => parse(value), /must be 'empty', \{ android: 'empty' \} or left out/);
});

test('a wrong platform or value is named', () => {
  assert.throws(
    () => parse({ web: 'empty' }),
    /web is not a platform with a first screen; use ios, android, mac, windows/,
  );
  assert.throws(() => parse({ androd: 'empty' }), /androd is not a platform/);
  assert.throws(() => parse({ android: true }), /firstScreen\.android must be 'empty' or left out, not true/);
});
