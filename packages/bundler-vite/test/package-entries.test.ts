import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  browserFile,
  exportedFile,
  importedFile,
  mainFile,
  mappedModule,
  nativeFiles,
  needsReactNative,
  packageName,
} from '../src/package-entries.ts';

const on = (...names: string[]) => new Set(names);

test('packageName: a path, a `#` import and a module with a scheme name no package', () => {
  assert.equal(packageName('pkg'), 'pkg');
  assert.equal(packageName('pkg/lib/a.js'), 'pkg');
  assert.equal(packageName('@scope/pkg/a'), '@scope/pkg');
  const others = [
    './a',
    '../a',
    '/a/b',
    'C:/a',
    'C:\\a',
    '#a',
    '\0a',
    '@scope',
    'node:fs',
    'node:fs/promises',
    'virtual:a',
  ];
  for (const other of [...others, '@scope/a:b', 'https://a.b/c']) assert.equal(packageName(other), undefined, other);
});

describe('exportedFile', () => {
  test('takes the first condition that holds, in the order of the package', () => {
    const manifest = { exports: { '.': { a: './a.js', b: { c: './bc.js' }, default: './d.js' } } };
    assert.equal(exportedFile(manifest, '.', on('b', 'a')), './a.js');
    assert.equal(exportedFile(manifest, '.', on('b', 'c')), './bc.js');
    assert.equal(exportedFile(manifest, '.', on('b')), './d.js');
  });

  test('reads a single file, conditions without a subpath, and a list', () => {
    assert.equal(exportedFile({ exports: './one.js' }, '.', on()), './one.js');
    assert.equal(exportedFile({ exports: './one.js' }, './sub', on()), undefined);
    assert.equal(exportedFile({ exports: { a: './a.js', default: './d.js' } }, '.', on('a')), './a.js');
    assert.equal(exportedFile({ exports: { '.': [{ a: './a.js' }, './b.js'] } }, '.', on()), './b.js');
    assert.equal(exportedFile({}, '.', on()), undefined);
  });

  test('a closed entry gives no file', () => {
    assert.equal(exportedFile({ exports: { '.': { a: null, default: './d.js' } } }, '.', on('a')), undefined);
  });

  test('takes an exact subpath first, then the longest pattern', () => {
    const manifest = {
      exports: { './*': './all/*.js', './lib/*': './lib/*/index.js', './lib/a': './a.js', './lib/private/*': null },
    };
    assert.equal(exportedFile(manifest, './lib/a', on()), './a.js');
    assert.equal(exportedFile(manifest, './lib/b', on()), './lib/b/index.js');
    assert.equal(exportedFile(manifest, './other', on()), './all/other.js');
    assert.equal(exportedFile(manifest, './lib/private/x', on()), undefined);
  });
});

test('importedFile reads the package’s own names', () => {
  const manifest = { imports: { '#io': { a: './io.a.js', default: './io.js' } } };
  assert.equal(importedFile(manifest, '#io', on('a')), './io.a.js');
  assert.equal(importedFile(manifest, '#io', on()), './io.js');
  assert.equal(importedFile({}, '#io', on()), undefined);
});

describe('nativeFiles', () => {
  test('lists what only native apps get, from exports, imports and the field', () => {
    const manifest = {
      exports: {
        '.': { 'react-native': './n.js', default: './p.js' },
        './same': { 'react-native': './s.js', default: './s.js' },
        './plain': './plain.js',
      },
      imports: { '#io': { 'react-native': './io.n.js', default: './io.js' } },
      'react-native': { './lib/x.js': './lib/x.n.js', fs: false as const },
    };
    assert.deepEqual(nativeFiles(manifest, [on('import')]).sort(), ['./io.n.js', './lib/x.n.js', './n.js']);
  });

  test('counts a file that only `require` or only `import` gets', () => {
    const manifest = {
      exports: { 'react-native': { import: './n.mjs', require: './n.cjs' }, default: './p.js' },
    };
    assert.deepEqual(nativeFiles(manifest, [on('import'), on('require')]).sort(), ['./n.cjs', './n.mjs']);
  });

  test('`exports` goes before a field that names one file', () => {
    assert.deepEqual(nativeFiles({ 'react-native': './n.js' }, [on()]), ['./n.js']);
    assert.deepEqual(nativeFiles({ 'react-native': './n.js', exports: './p.js' }, [on()]), []);
  });
});

test('mappedModule finds a file written with or without its ending, and a refused module', () => {
  const field = { './lib/a': './n/a.js', './lib/b.js': false as const, './dir': './n/dir.js', ws: './n/ws.js' };
  assert.equal(mappedModule(field, './lib/a.js'), './n/a.js');
  assert.equal(mappedModule(field, './lib/b.js'), false);
  assert.equal(mappedModule(field, './dir/index.js'), './n/dir.js');
  assert.equal(mappedModule(field, 'ws'), './n/ws.js');
  assert.equal(mappedModule(field, './lib/c.js'), undefined);
  assert.equal(mappedModule(field, 'toString'), undefined);
  assert.equal(mappedModule('./n.js', './lib/a.js'), undefined);
});

test('mainFile is the plain entry', () => {
  assert.equal(mainFile({ exports: { browser: './b.js', default: './a.js' }, main: './old.js' }, on()), './a.js');
  assert.equal(mainFile({ module: 'es/a.js', main: './a.js' }, on()), './es/a.js');
  assert.equal(mainFile({}, on()), './index.js');
});

test('browserFile names the file for browsers only where it replaces the one that was taken', () => {
  const same = { exports: { '.': { browser: './a.js', default: './a.js' } } };
  const other = { exports: { '.': { browser: './b.js', default: './a.js' } } };
  assert.equal(browserFile(same, '.', on(), './a.js'), undefined);
  assert.equal(browserFile(other, '.', on(), './a.js'), './b.js');
  assert.equal(browserFile({ browser: './b.js' }, '.', on(), './a.js'), './b.js');
  assert.equal(browserFile({ browser: './b.js' }, './sub', on(), './sub.js'), undefined);
  const map = { browser: { fs: false as const, './a.js': './b.js' } };
  assert.equal(browserFile(map, '.', on(), './a.js'), './b.js');
  assert.equal(browserFile(map, '.', on(), './c.js'), undefined);
  assert.equal(browserFile({ ...map, exports: './a.js' }, '.', on(), './a.js'), './b.js');
});

test('needsReactNative knows React Native, Expo and what is made for them', () => {
  const yes =
    'react-native react-native/Libraries/x react-native-mmkv @react-native/assets @react-native-async-storage/async-storage expo expo-crypto expo/fetch @expo/vector-icons';
  const no = 'react ./react-native.js reactive expose @exponent/x some-react-native';
  assert.deepEqual(
    yes.split(' ').filter((name) => !needsReactNative(name)),
    [],
  );
  assert.deepEqual(no.split(' ').filter(needsReactNative), []);
});
