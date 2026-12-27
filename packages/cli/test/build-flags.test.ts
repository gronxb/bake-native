import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { BUILD_FLAGS, CAPABILITY_FLAGS } from '../../core/test/build-flags.ts';
import { type NativeCapabilities, nativeDefines } from '../src/build-bundle.ts';

const WHERE = 'add it to, or take it out of, packages/core/test/build-flags.ts';

/** What `bake build` defines for an app that uses every feature, or none. */
const defined = (used: boolean) =>
  nativeDefines('ios', {}, new Proxy({} as NativeCapabilities, { get: () => used }), false, false);

test('the flag list of the tests is the one that bake build defines', () => {
  const none = defined(false);
  const all = defined(true);
  const flags = Object.keys(none).filter((key) => key.startsWith('__BAKE_') && /^(true|false)$/.test(none[key]));
  assert.deepEqual(flags.sort(), [...BUILD_FLAGS, '__BAKE_DEV__'].sort(), WHERE);
  assert.deepEqual(flags.filter((key) => none[key] !== all[key]).sort(), [...CAPABILITY_FLAGS].sort(), WHERE);
});

test('host-runtime.js reads no flag that is missing in the list', () => {
  const source = readFileSync(new URL('../../core/src/host-runtime.js', import.meta.url), 'utf8');
  const read = [...new Set(source.match(/\b__BAKE_[A-Z_]+__/g))];
  assert.ok(read.includes('__BAKE_WEB_FETCH__'));
  const known = new Set<string>([...BUILD_FLAGS, '__BAKE_DEV__']);
  assert.deepEqual(
    read.filter((flag) => !known.has(flag)),
    [],
    WHERE,
  );
});
