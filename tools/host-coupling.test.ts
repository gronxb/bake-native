import { describe, expect, test } from 'vitest';
import { classifyHostFile, summarizeChanges, summarizeHistory } from './host-coupling-logic.ts';

const rust = 'native/rust/crates/bake-';
const ui = 'native/uikit/Sources/Box.swift';
const android = 'native/android/bakenative/src/main/Host.kt';
const gpui = rust + 'host-gpui/src/scene.rs';
const css = rust + 'css/src/cascade.rs';
const commit = (subject: string, ...paths: string[]) =>
  '\0abc def\n' + subject + '\0' + (paths.length ? '\n' + paths.join('\0') + '\0' : '');

describe('fix history', () => {
  test('counts distinct hosts even alongside core, and uses only host fixes in the ratio', () => {
    const log = [
      commit('fix(ui): draw', ui, rust + 'abi/src/lib.rs', css),
      commit('FIX: bind', android, rust + 'host-android/src/lib.rs'),
      commit('Fix desktop', gpui),
      commit('fix: two', ui, android),
      commit('fix: three', rust + 'abi/src/lib.rs', rust + 'host-android/src/lib.rs', gpui, css),
      commit('fix: core', css, 'README.md'),
      commit('fix: unrelated', 'packages/core/src/style.js'),
      commit('fixed typo', gpui),
      commit('feat: fix', android),
      commit('fix: merge', ui, android).replace('abc def', 'abc def fed'),
    ]
      .join('')
      .replaceAll('\n', '\r\n');
    expect(summarizeHistory(log)).toEqual({
      commits: 10,
      merges: 1,
      totalFixes: 7,
      singleHost: 3,
      multiHost: 2,
      coreOnly: 1,
      multiHostRatio: 2 / 5,
    });
  });

  test('matches core crate boundaries and reports null for an empty denominator', () => {
    const crates = ['core', 'css', 'host', 'services', 'svg', 'text', 'text-ios', 'text-windows'];
    const log = crates.map((name) => commit('fix: update', rust + name + '/src/lib.rs')).join('');
    expect(
      summarizeHistory(log + commit('fix: other', rust + 'host-extra/src/lib.rs', 'native/uikit-tests/T.swift')),
    ).toMatchObject({ totalFixes: 9, coreOnly: 8, singleHost: 0, multiHost: 0, multiHostRatio: null });
  });

  test('keeps embedded newlines in paths and counts non-ASCII filenames', () => {
    const log = commit('fix: paths', 'native/android/例.kt', 'notes/line\n' + ui);
    expect(summarizeHistory(log)).toMatchObject({ singleHost: 1, multiHost: 0 });
  });

  test('counts the root commit, empty fixes and test paths in history', () => {
    const log = commit('fix: root', 'native/android/src/test/T.kt').replace('abc def', 'abc ') + commit('fix: empty');
    expect(summarizeHistory(log)).toMatchObject({ commits: 2, totalFixes: 2, singleHost: 1, multiHostRatio: 0 });
  });
});

describe('PR files', () => {
  test.each([
    ['native/uikit/Sources/UICollectionView.swift', 'uikit'],
    ['native/android/RecyclerView.kt', 'android'],
    ['native/android/BakeRootInputAndIme.kt', 'android'],
    [rust + 'abi/src/native_host.rs', 'uikit'],
    [rust + 'host-android/src/host_jni.rs', 'android'],
    [rust + 'host-gpui/src/a11y/actions.rs', 'gpui'],
    [rust + 'host-gpui/src/window/titlebar.rs', 'gpui'],
  ])('recognizes OS bindings in %s', (path, host) => {
    expect(classifyHostFile(path)).toEqual({ path, host, classification: 'os-binding', reason: expect.any(String) });
  });

  test.each([
    'native/android/BakeTextLayoutMath.kt',
    'native/uikit/Sources/BakeBoxDecorations.swift',
    rust + 'abi/src/native_host_effects.rs',
    rust + 'host-android/src/css_mask.rs',
    rust + 'host-gpui/src/element/geometry.rs',
    rust + 'host-gpui/src/scene/builder/paint.rs',
  ])('flags semantic work even under a bridge in %s', (path) => {
    expect(classifyHostFile(path)).toMatchObject({ classification: 'semantic', reason: expect.any(String) });
  });

  test('ignores non-host files, tests, demos and metadata, and marks unknown roles for review', () => {
    const paths = [
      css,
      'README.md',
      'native/uikit/Sources/BoxTests.swift',
      'native/android/BakeHostTest.kt',
      'native/android/src/test/java/Fake.java',
      'native/android/src/androidTest/Activity.kt',
      'native/android/bakenative-demo/src/main/Activity.kt',
      rust + 'abi/Cargo.toml',
      rust + 'abi/src/effects_tests.rs',
      rust + 'host-gpui/tests/paint.rs',
      rust + 'host-gpui/src/host/test_bridge.rs',
      rust + 'host-android/src/batch/oracles.rs',
    ];
    expect(summarizeChanges(paths)).toMatchObject({ total: 0, files: [], target: 0 });
    const pr = summarizeChanges([...paths, ui, android, gpui, 'native/android/RecyclerView.kt']);
    expect(pr).toMatchObject({ total: 4, byHost: { uikit: 1, android: 2, gpui: 1 }, osBinding: 1, semantic: 3 });
    expect(pr.files[0].reason).toContain('review');
  });
});
