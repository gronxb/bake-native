// The rule that no registry module names a folder of the user itself (tools/module-folders.ts).
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { findModuleFolderViolations, MODULES_WITH_OWN_FOLDERS } from './module-folders.ts';

const swift = (text: string, path = 'registry/modules/x/X.swift') =>
  findModuleFolderViolations(path, text).map(({ line, match }) => `${line} ${match}`);
const rust = (text: string, path = 'registry/modules/x/x.rs') => swift(text, path);

test('a module that asks a desktop for one of its folders is found', () => {
  for (const line of [
    'fm.urls(for: .documentDirectory, in: .userDomainMask)',
    'fm.urls(for: .cachesDirectory, in: .userDomainMask)',
    'try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)',
    'FileManager.default.temporaryDirectory',
    'URL.documentsDirectory',
    'NSTemporaryDirectory()',
    'NSHomeDirectory()',
  ]) {
    assert.equal(swift(line).length, 1, line);
    assert.equal(swift(`#if os(macOS)\n${line}\n#endif`).length, 1, line);
    assert.equal(swift(`#if BAKE_GPUI\n${line}\n#endif`).length, 1, line);
  }
  for (const line of [
    'std::env::temp_dir()',
    'std::env::var_os("LOCALAPPDATA")',
    'var("USERPROFILE")',
    'std::env::home_dir()',
  ])
    assert.equal(rust(line).length, 1, line);
});

test('iOS, where each app has a container, may ask the system', () => {
  const ask = 'fm.temporaryDirectory';
  assert.deepEqual(swift(`#if os(iOS)\n${ask}\n#endif`), []);
  assert.deepEqual(swift(`#if os(macOS)\nAppDirectories.current.temporary\n#else\n${ask}\n#endif`), []);
  assert.deepEqual(swift(`#if !os(macOS)\n${ask}\n#else\n${ask}\n#endif`), ['4 .temporaryDirectory']);
  assert.deepEqual(swift(`#if os(iOS)\n#if DEBUG\n${ask}\n#endif\n#endif\n${ask}`), ['6 .temporaryDirectory']);
  assert.deepEqual(swift(ask, 'registry/modules/x/X.ios.swift'), []);
  assert.deepEqual(swift(ask, 'registry/modules/x/X.mac.swift'), ['1 .temporaryDirectory']);
});

test('tests, comments, the own properties of a module and other files are left alone', () => {
  assert.deepEqual(swift('fm.temporaryDirectory', 'registry/modules/x/XTests.swift'), []);
  assert.deepEqual(swift('// fm.temporaryDirectory\n  /// NSHomeDirectory()'), []);
  assert.deepEqual(swift('self.documentDirectory = AppDirectories.current.documents.absoluteString'), []);
  assert.deepEqual(rust('fn a() {}\n#[cfg(test)]\nmod tests { fn b() { std::env::temp_dir(); } }'), []);
  assert.deepEqual(rust('std::env::temp_dir()', 'native/rust/crates/bake-core/src/x.rs'), []);
});

test('a listed module is let through only while it names a folder', () => {
  for (const path of MODULES_WITH_OWN_FOLDERS) {
    const ask = path.endsWith('.rs') ? 'std::env::temp_dir()' : 'fm.temporaryDirectory';
    assert.deepEqual(swift(ask, path), []);
    assert.match(swift('nothing', path)[0]!, /remove it from MODULES_WITH_OWN_FOLDERS/);
  }
});
