import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'vitest';
import { CLIPBOARD_TESTS, SCREEN_PROGRAMS, hostPrograms, usesDesktop, withoutDesktop } from './check-desktop-tests.ts';

const crate = resolve(import.meta.dirname, '../native/rust/crates/bake-host-gpui');
const skips = CLIPBOARD_TESTS.map((name) => `--skip=${name}`);
const sources = ['src', 'tests'].flatMap((folder) =>
  readdirSync(join(crate, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.rs'))
    .map((file) => ({ file: `${folder}/${file}`, text: readFileSync(join(crate, folder, file), 'utf8') })),
);

test('only CI and an explicit wish run the tests that use the desktop', () => {
  assert.equal(usesDesktop({}), false);
  assert.equal(usesDesktop({ BAKE_CHECK_DESKTOP_TESTS: '0' }), false);
  assert.equal(usesDesktop({ BAKE_CHECK_DESKTOP_TESTS: '1' }), true);
  assert.equal(usesDesktop({ CI: 'true' }), true);
});

test('named crates: the others run as before, the host without its screen program and clipboard tests', () => {
  const args = ['test', '--manifest-path', 'm', '-p', 'bake-core', '-p', 'bake-host-gpui', '-p', 'bake-wasm'];
  assert.deepEqual(withoutDesktop(args, ['last_window', 'picture_edges']), [
    ['test', '--manifest-path', 'm', '-p', 'bake-core', '-p', 'bake-wasm'],
    [
      'test',
      '--manifest-path',
      'm',
      '-p',
      'bake-host-gpui',
      '--lib',
      '--bins',
      '--test',
      'last_window',
      '--',
      ...skips,
    ],
  ]);
});

test('the workspace: the same rule', () => {
  const args = ['test', '--profile', 'unit-perf', '--workspace', '-q'];
  assert.deepEqual(withoutDesktop(args, ['last_window', 'picture_edges']), [
    [...args, '--exclude', 'bake-host-gpui'],
    [
      'test',
      '--profile',
      'unit-perf',
      '-q',
      '-p',
      'bake-host-gpui',
      '--lib',
      '--bins',
      '--test',
      'last_window',
      '--',
      ...skips,
    ],
  ]);
});

test('a command without the host stays as it is', () => {
  assert.deepEqual(withoutDesktop(['test', '-p', 'bake-core'], ['picture_edges']), [['test', '-p', 'bake-core']]);
});

test('every program of the host is known, except the ones that need a feature', () => {
  const programs = hostPrograms(crate);
  for (const name of [...SCREEN_PROGRAMS, 'last_window', 'gpui_host_tests']) assert.ok(programs.includes(name), name);
  assert.ok(!programs.includes('blurred_text'));
});

test('the list has every test of the host that uses the clipboard', () => {
  const found = sources.flatMap(({ text }) =>
    text
      .split(/^\s*#\[test\]/m)
      .slice(1)
      .filter((body) => /CLIPBOARD\w*_LOCK|"Clipboard"/.test(body.split(/^}/m)[0]!))
      .map((body) => /fn (\w+)/.exec(body)?.[1]),
  );
  assert.deepEqual(found.sort(), [...CLIPBOARD_TESTS].sort());
});

test('the list has every program of the host that reads the screen', () => {
  const found = sources.filter(({ file, text }) => file.startsWith('tests/') && /fn read_screen\b/.test(text));
  assert.deepEqual(
    found.map(({ file }) => file),
    SCREEN_PROGRAMS.map((name) => `tests/${name}.rs`),
  );
});
