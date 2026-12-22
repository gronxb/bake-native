import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, test } from 'vitest';
import { validateScreens } from './screens.ts';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

const ROOT = resolve('/virtual/app');

describe('validateScreens (in-memory ConfigFs)', () => {
  test('returns undefined when omitted and normalizes shorthand array form', () => {
    const fs = createMemoryFs({ root: ROOT });
    assert.equal(validateScreens(undefined, ROOT, '', fail, fs), undefined);
    assert.deepEqual(validateScreens(['login', 'home_v2', 'settings-1'], ROOT, '', fail, fs), {
      names: ['login', 'home_v2', 'settings-1'],
      defaultScreen: 'login',
      allHaveEntries: false,
      entries: [
        { name: 'login', default: true },
        { name: 'home_v2', default: false },
        { name: 'settings-1', default: false },
      ],
    });
  });

  test('normalizes object form with explicit default, bake: false, and POSIX entry paths', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: {
        'src/screens/Login.tsx': 'export default () => null;',
        'src/screens/Main.tsrx': 'export default () => null;',
      },
    });

    const res = validateScreens(
      {
        login: { entry: './src/screens/Login.tsx' },
        main: { entry: './src/screens/Main.tsrx', default: true, bake: false },
      },
      ROOT,
      '',
      fail,
      fs,
    );

    assert.equal(res?.defaultScreen, 'main');
    assert.equal(res?.allHaveEntries, true);
    assert.deepEqual(res?.entries, [
      {
        name: 'login',
        entry: 'src/screens/Login.tsx',
        entryAbs: join(ROOT, 'src/screens/Login.tsx'),
        default: false,
      },
      {
        name: 'main',
        entry: 'src/screens/Main.tsrx',
        entryAbs: join(ROOT, 'src/screens/Main.tsrx'),
        default: true,
        bake: false,
      },
    ]);

    // When no screen sets default: true, the first screen becomes default
    const implicitDefault = validateScreens({ first: {}, second: {} }, ROOT, '', fail, fs);
    assert.equal(implicitDefault?.defaultScreen, 'first');
    assert.equal(implicitDefault?.entries[0].default, true);
    assert.equal(implicitDefault?.entries[1].default, false);
    assert.equal(implicitDefault?.allHaveEntries, false);
  });

  test("firstScreen: 'empty' marks one screen and takes no other value", () => {
    const fs = createMemoryFs({ root: ROOT });
    const { entries } = validateScreens({ main: {}, camera: { firstScreen: 'empty' } }, ROOT, '', fail, fs)!;
    assert.deepEqual(entries, [
      { name: 'main', default: true },
      { name: 'camera', default: false, firstScreen: 'empty' },
    ]);
    assert.throws(
      () => validateScreens({ a: { firstScreen: true } }, ROOT, '', fail, fs),
      /screens\.a\.firstScreen must be 'empty' or left out, not true/,
    );
  });

  test('rejects invalid screen ids, duplicates, multiple defaults, unknown keys, and directory entries', () => {
    const fs = createMemoryFs({
      root: ROOT,
      dirs: ['src/screens/dir.tsx'],
    });

    assert.throws(() => validateScreens([], ROOT, '', fail, fs), /must be non-empty/);
    assert.throws(() => validateScreens({}, ROOT, '', fail, fs), /must declare at least one screen/);
    assert.throws(() => validateScreens('login', ROOT, '', fail, fs), /must be a non-empty array/);
    assert.throws(() => validateScreens(['BadId'], ROOT, '', fail, fs), /not a valid screen id/);
    assert.throws(() => validateScreens(['a', 'a'], ROOT, '', fail, fs), /listed twice/);
    assert.throws(() => validateScreens({ BadId: {} }, ROOT, '', fail, fs), /not a valid screen id/);
    assert.throws(() => validateScreens({ a: 'bad' }, ROOT, '', fail, fs), /must be an object/);
    assert.throws(() => validateScreens({ a: { foo: 1 } }, ROOT, '', fail, fs), /unknown key screens\.a\.foo/);
    assert.throws(() => validateScreens({ a: { default: 'true' } }, ROOT, '', fail, fs), /must be a boolean/);
    assert.throws(() => validateScreens({ a: { bake: 0 } }, ROOT, '', fail, fs), /must be a boolean/);
    assert.throws(
      () => validateScreens({ a: { default: true }, b: { default: true } }, ROOT, '', fail, fs),
      /at most one screen may set default: true/,
    );
    assert.throws(
      () => validateScreens({ a: { entry: './src/screens/dir.tsx' } }, ROOT, '', fail, fs),
      /must be a file, not a directory/,
    );
  });
});
