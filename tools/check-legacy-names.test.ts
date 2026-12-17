// node --test tools/check-legacy-names.test.ts
// No names from before the rename (tools/check-legacy-names.ts): each old name is found with its
// place, current names and look-alikes are not, marked lines and ALLOWED data pass, binaries are
// read in a directory scan, and the repository's own files pass.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { checkPaths, checkTracked, findLegacyNames } from './check-legacy-names.ts';

const script = fileURLToPath(new URL('./check-legacy-names.ts', import.meta.url));
const ids = (text) => findLegacyNames(text).map((v) => v.id);

test('every old name is found, with its line and column', () => {
  assert.deepEqual(
    findLegacyNames("x\nimport '@octapus-js/core';").map(({ line, column, match }) => ({ line, column, match })),
    [{ line: 2, column: 10, match: 'octapus' }],
  );
  assert.deepEqual(ids('run `oct build --target ios`'), ['oct']);
  assert.deepEqual(ids('oct.config.ts'), ['oct']);
  assert.deepEqual(ids('app.octframe'), ['octframe']);
  assert.deepEqual(ids('set OCTAPUS_HERMESC'), ['octapus']);
  assert.deepEqual(ids('OCT_DIRECT=0 and __OCT_TRACE'), ['OCT_', 'OCT_']);
  assert.deepEqual(ids('oct-css-lint, oct-bake'), ['oct-', 'oct-']);
  assert.deepEqual(ids('style.oct_inline'), ['oct_']);
  assert.deepEqual(ids('OctView and makeOctModuleError'), ['Oct', 'Oct']);
  assert.deepEqual(ids('import OctapusKit'), ['octapus']);
  assert.deepEqual(ids('BakeNative v2 and /target/bake-native-v2/debug'), ['v2', 'v2']);
  assert.deepEqual(ids('v2 direct bridge and v2 native ABI'), ['v2', 'v2']);
  // The snapshot format's retired internal name, in any case or spelling it joins.
  assert.deepEqual(ids('writes BN2B `frame.baked`'), ['BN2B']);
  assert.deepEqual(ids('const BN2B_MAGIC = 0x42324e42; bn2bHash'), ['BN2B', 'BN2B']);
  assert.deepEqual(ids('magic: "BN2B" (BN2B v2)'), ['BN2B', 'BN2B']);
});

test('current names and look-alikes are not old names', () => {
  for (const text of [
    '@bake-native/octane',
    'octane',
    'Octane',
    'OCTANE_VERSION',
    'octet-stream',
    'October',
    '<!DOCTYPE html>',
    'doctor',
    'oct-40',
    '/workspace/oct/packages',
    'value.oct',
    'JanFebMarAprMayJunJulAugSepOctNovDec',
    'bake-css-lint',
    'BakeNativeRootView',
    'e.__oct_frag = true',
    'libGLESv2.so',
    'mipmap-anydpi-v26',
    'binary `.baked` format 2',
    'BAKED_MAGIC = 0x42324e42',
  ]) {
    assert.deepEqual(ids(text), [], text);
  }
});

test('a line marked bake-legacy-name keeps its old name', () => {
  assert.deepEqual(ids("const LEGACY = 'oct-modules.json'; // bake-legacy-name"), []);
});

test('tracked files: ALLOWED data and superseded registry versions pass, the rest does not', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-legacy-'));
  const files = {
    'packages/core/a.js': 'see https://octapusjs.dev\n',
    'native/rust/vendor/taffy/NOTES.md': 'Octapus 120 ms\n',
    'native/uikit-tests/LinkingTests.swift': 'let a = "https://octapusjs.dev"\nlet b = OctView()\n',
    'registry/r/index.json': JSON.stringify({
      modules: { share: { latest: '2.0.1', versions: { '1.0.0': {}, '2.0.1': {} } } },
    }),
    'registry/r/share/1.0.0.json': '"import OctapusKit"',
    'registry/r/share/2.0.1.json': '"import OctapusKit"',
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  assert.deepEqual(
    checkTracked(Object.keys(files), root).map((v) => `${v.file}:${v.line}:${v.id}`),
    [
      'packages/core/a.js:1:octapus',
      'native/uikit-tests/LinkingTests.swift:2:Oct', // the URL is allowed there, the symbol is not
      'registry/r/share/2.0.1.json:1:octapus', // the latest version ships
    ],
  );
});

test('a directory scan reads binaries byte for byte', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-legacy-'));
  writeFileSync(
    join(dir, 'tool'),
    Buffer.concat([Buffer.from([0x7f, 0x45, 0, 0]), Buffer.from('usage: oct-frame <bundle>'), Buffer.from([0])]),
  );
  writeFileSync(join(dir, 'ok.js'), 'export const name = "bake";\n');
  // A real snapshot starts with the format's magic bytes: that is data, not a name.
  writeFileSync(
    join(dir, 'frame.baked'),
    Buffer.concat([Buffer.from([0x42, 0x4e, 0x32, 0x42, 2, 0]), Buffer.alloc(74)]),
  );
  assert.deepEqual(
    checkPaths([dir]).map((v) => [v.offset, v.id]),
    [[11, 'oct-']],
  );
  writeFileSync(join(dir, 'notes.md'), 'the bn2b header\n');
  assert.deepEqual(
    checkPaths([join(dir, 'notes.md')]).map((v) => [v.line, v.id]),
    [[1, 'BN2B']],
  );
});

test('the CLI reports the place, the name and its replacement, exit 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-legacy-'));
  writeFileSync(join(dir, 'help.txt'), 'Usage:\n  npx oct build\n');
  const r = spawnSync(process.execPath, [script, 'help.txt'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^help\.txt:2:7: oct \(now the bake CLI\)/m);
  assert.match(r.stderr, /renamed from Octapus/);
});

test('the repository has no names from before the rename', () => {
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
