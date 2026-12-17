import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, test } from 'vitest';
import {
  displayPath,
  locate,
  position,
  resolveContainedRelativePath,
  validateNoSymlinksAndNonEmpty,
} from './source.ts';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

const ROOT = resolve('/virtual/app');
const OUTSIDE = resolve('/virtual/outside');

describe('source location helpers', () => {
  test('displayPath returns relative path when inside cwd, basename when equal, absolute when outside', () => {
    const base = resolve('/workspace/app');
    assert.equal(displayPath(join(base, 'bake.config.ts'), base), 'bake.config.ts');
    assert.equal(displayPath(join(base, 'sub/bake.config.ts'), base), join('sub', 'bake.config.ts'));
    assert.equal(displayPath(base, base), 'app');
    const outside = resolve('/other/place/bake.config.ts');
    assert.equal(displayPath(outside, base), outside);
  });

  test('position formats 1-based line:column and returns empty string for -1', () => {
    const text = 'export default {\n  targets: [\n    "web",\n  ],\n};\n';
    assert.equal(position(text, -1), '');
    assert.equal(position(text, 0), ':1:1');
    assert.equal(position(text, text.indexOf('targets')), ':2:3');
    assert.equal(position(text, text.indexOf('"web"')), ':3:5');
  });

  test('locate finds first occurrence or returns empty string', () => {
    const text = 'line1\n  foo: 1,\n  bar: 2,\n';
    assert.equal(locate(text, 'foo'), ':2:3');
    assert.equal(locate(text, 'bar'), ':3:3');
    assert.equal(locate(text, 'missing'), '');
  });
});

describe('resolveContainedRelativePath (in-memory ConfigFs)', () => {
  test('resolves an existing contained file and enforces optional extension regex', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'assets/bg.png': 'png' } });

    const resolved = resolveContainedRelativePath(
      './assets/bg.png',
      'dmg.background',
      ROOT,
      ':2:3',
      fail,
      /\.png$/i,
      'a relative .png image path',
      fs,
    );
    assert.equal(resolved, join(ROOT, 'assets/bg.png'));

    assert.throws(
      () =>
        resolveContainedRelativePath(
          './assets/bg.png',
          'dmg.background',
          ROOT,
          ':2:3',
          fail,
          /\.tiff$/i,
          'a relative .tiff image path',
          fs,
        ),
      /dmg\.background must be a relative \.tiff image path/,
    );
  });

  test('rejects empty, non-string, absolute, traversal, missing, and symlinked paths', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: {
        'real.txt': 'ok',
        [join(OUTSIDE, 'secret.txt')]: 'secret',
      },
      symlinks: {
        'link.txt': 'real.txt',
        'escape-dir': OUTSIDE,
      },
    });

    assert.throws(
      () => resolveContainedRelativePath('', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field must be a relative path/,
    );
    assert.throws(
      () => resolveContainedRelativePath(123, 'field', ROOT, '', fail, undefined, undefined, fs),
      /field must be a relative path/,
    );
    assert.throws(
      () => resolveContainedRelativePath('/etc/passwd', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field must be relative to bake\.config\.ts/,
    );
    assert.throws(
      () => resolveContainedRelativePath('C:\\foo\\bar.txt', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field must be relative to bake\.config\.ts/,
    );
    assert.throws(
      () => resolveContainedRelativePath('\\\\server\\share\\a.txt', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field must be relative to bake\.config\.ts/,
    );
    assert.throws(
      () => resolveContainedRelativePath('../outside.txt', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field must stay inside the app directory/,
    );
    assert.throws(
      () => resolveContainedRelativePath('./missing.txt', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field: cannot find "\.\/missing\.txt" relative to bake\.config\.ts/,
    );
    assert.throws(
      () => resolveContainedRelativePath('./link.txt', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field: "\.\/link\.txt" cannot be a symbolic link/,
    );
    assert.throws(
      () => resolveContainedRelativePath('./escape-dir/secret.txt', 'field', ROOT, '', fail, undefined, undefined, fs),
      /field: "\.\/escape-dir\/secret\.txt" resolves outside the app directory/,
    );
  });
});

describe('validateNoSymlinksAndNonEmpty (in-memory ConfigFs)', () => {
  test('accepts non-empty nested directories with regular files', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'data/sub/file.bin': 'bytes' } });
    assert.doesNotThrow(() => validateNoSymlinksAndNonEmpty(join(ROOT, 'data'), 'res', '', fail, fs));
  });

  test('rejects empty directories, empty nested directories, symlinks, and unreadable/missing directories', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: { 'target.txt': 'x' },
      dirs: ['empty', 'nested/empty', 'unreadable'],
      symlinks: { 'with-link/bad': 'target.txt' },
      unreadableDirs: ['unreadable'],
    });

    assert.throws(
      () => validateNoSymlinksAndNonEmpty(join(ROOT, 'empty'), 'res', '', fail, fs),
      /res: directory cannot be empty/,
    );
    assert.throws(
      () => validateNoSymlinksAndNonEmpty(join(ROOT, 'nested'), 'res', '', fail, fs),
      /res\/empty: directory cannot be empty/,
    );
    assert.throws(
      () => validateNoSymlinksAndNonEmpty(join(ROOT, 'with-link'), 'res', '', fail, fs),
      /symbolic link "bad" is not allowed inside packaged resources/,
    );
    assert.throws(
      () => validateNoSymlinksAndNonEmpty(join(ROOT, 'unreadable'), 'res', '', fail, fs),
      /cannot read directory/,
    );
    assert.throws(
      () => validateNoSymlinksAndNonEmpty(join(ROOT, 'does-not-exist'), 'res', '', fail, fs),
      /cannot read directory/,
    );
  });
});
