// The third-party notices of the BakeNative runtime inside app outputs (tools/release/third-party.ts
// runtimeInventory): the Apple runtime's frameworks (tools/build-xcframework), the Android runtime
// AAR (tools/build-android-aar), a Windows app's own host (bake package --standalone). Runs cargo
// (`cargo tree` for each runtime's targets) and reads the Rust standard library of each target, which must be
// installed; Hermes' texts come from vendor/hermes at the pinned commit (the release job's checkout).
//   node --test tools/release/runtime-notices.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REQUIRED } from '../../packages/cli/src/notices.ts';
import { RUNTIME_TRIPLES, runtimeInventory, vcRuntimeComponent } from './third-party.ts';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const compat = JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8'));
const pinned =
  spawnSync('git', ['-C', join(repo, 'vendor/hermes'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() ===
  compat.hermes.commit;
const names = (inv) => inv.components.map((c) => c.name);

test(
  'the Apple runtime: BakeNative, its crates for each slice, the Rust standard library and Hermes',
  { skip: !pinned },
  () => {
    assert.deepEqual(RUNTIME_TRIPLES.apple, ['aarch64-apple-ios', 'aarch64-apple-ios-sim']);
    const ios = runtimeInventory('apple', { triples: ['aarch64-apple-ios'], where: 'BakeNativeKit.framework' });
    assert.deepEqual(ios.problems, []);
    for (const required of [
      REQUIRED.bakeNative,
      REQUIRED.hermes,
      REQUIRED.rustStd,
      'LLVH (LLVM support code in Hermes)',
      'taffy',
    ])
      assert.ok(names(ios).includes(required), required);
    // First-party crates are BakeNative's code (its Apache-2.0 notice), not listed one by one.
    assert.ok(
      !names(ios).some((n) => /^bake-/.test(n)),
      names(ios)
        .filter((n) => /^bake-/.test(n))
        .join(', '),
    );
    assert.ok(
      ios.components.every((c) => c.where.join() === 'BakeNativeKit.framework' && c.texts.some((t) => t.text.trim())),
    );
    // Not the Android runtime's code.
    assert.ok(!names(ios).includes('jni') && !names(ios).includes(REQUIRED.libcxx));
  },
);

test(
  "the Android runtime AAR: its crates for the ABIs, libc++ and a sibling crate's license files",
  { skip: !pinned },
  () => {
    const aar = runtimeInventory('android', { where: ['jni/arm64-v8a/libbakenative.so'] });
    assert.deepEqual(aar.problems, []);
    for (const required of [REQUIRED.bakeNative, REQUIRED.hermes, REQUIRED.rustStd, REQUIRED.libcxx, 'jni'])
      assert.ok(names(aar).includes(required), required);
    // jni-sys-macros is published without its license files: those of jni-sys, the same repository and version.
    const macros = aar.components.find((c) => c.name === 'jni-sys-macros');
    if (macros)
      assert.match(macros.texts[0].title, /of jni-sys .*published from the same repository without license files/);
    // The AAR carries them as an asset of its own directory (tools/build-android-aar/build.ts).
    const gradle = readFileSync(join(repo, 'native/android/bakenative/build.gradle.kts'), 'utf8');
    assert.match(
      gradle,
      /if \(runtimeAar\) variant\.sources\.assets\?\.addStaticSourceDirectory\("build\/runtimeNotices"\)/,
    );
    const build = readFileSync(join(repo, 'tools/build-android-aar/build.ts'), 'utf8');
    assert.match(build, /export const NOTICES_ASSET_DIR = 'bakenative-runtime'/);
    assert.match(build, /join\(android, 'bakenative\/build\/runtimeNotices'\)/);
  },
);

test("a Windows app's host: its crates, Hermes and the VC++ runtime it ships", { skip: !pinned }, () => {
  // Unified Rust GPUI desktop host (bake-host-gpui).
  const manifest = join(repo, 'native/rust/Cargo.toml');
  assert.ok(existsSync(manifest));
  const dlls = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
  const win = runtimeInventory('windows', {
    manifest,
    pkg: 'bake-host-gpui',
    roots: [repo],
    dlls,
    where: ['App.exe', 'hermesvm.dll', ...dlls],
  });
  assert.deepEqual(win.problems, []);
  for (const required of [REQUIRED.bakeNative, REQUIRED.hermes, REQUIRED.rustStd, REQUIRED.vcRuntime, 'windows'])
    assert.ok(names(win).includes(required), required);
  const vc = win.components.find((c) => c.name === REQUIRED.vcRuntime);
  assert.match(
    vc.texts[0].text,
    /msvcp140\.dll, vcruntime140\.dll, vcruntime140_1\.dll are Microsoft Visual C\+\+ runtime files, copied unmodified/,
  );
  assert.match(
    vcRuntimeComponent(['App.exe'], []).texts[0].text,
    /The executable links Microsoft Visual C\+\+ runtime code/,
  );
  assert.throws(() => runtimeInventory('windows', { where: 'App.exe' }), /pass the app host's manifest and package/);
  assert.throws(() => runtimeInventory('linux', { where: 'x' }), /unknown runtime linux/);
});
