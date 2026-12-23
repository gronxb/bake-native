import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { ANDROID_ABIS, androidAbi, parseAndroidAbis } from '../packages/codegen/src/link/android-abis.ts';
import { answer } from './android-abis.ts';

const repo = join(import.meta.dirname, '..');

test('32-bit ARM has a different name for Rust, clang and the sysroot', () => {
  const { rust, clang, sysroot } = androidAbi('armeabi-v7a');
  assert.deepEqual(
    [rust, clang, sysroot],
    ['armv7-linux-androideabi', 'armv7a-linux-androideabi', 'arm-linux-androideabi'],
  );
});

test('a list is split on commas and spaces, without repeats; an unknown ABI names the choices', () => {
  assert.deepEqual(
    parseAndroidAbis('armeabi-v7a, arm64-v8a armeabi-v7a').map((a) => a.abi),
    ['armeabi-v7a', 'arm64-v8a'],
  );
  assert.throws(() => parseAndroidAbis('arm64-v8a,x86'), /"x86".*arm64-v8a, armeabi-v7a, x86_64/);
  assert.throws(() => parseAndroidAbis(' , '), /No Android ABI/);
});

test('shell scripts read one line per question', () => {
  assert.equal(answer('api'), '28');
  assert.equal(answer('rust', 'arm64-v8a,armeabi-v7a'), 'aarch64-linux-android armv7-linux-androideabi');
  assert.equal(answer('sysroot', 'armeabi-v7a'), 'arm-linux-androideabi');
  assert.throws(() => answer('machine', 'arm64-v8a'), /usage/);
});

test('the lists that cannot import this one agree with it', () => {
  const read = (file: string) => readFileSync(join(repo, file), 'utf8');
  const buildRs = read('native/rust/crates/bake-jsi/build.rs');
  const formatjs = read('tools/release/formatjs-build.sh');
  const release = read('.github/workflows/release.yml');
  for (const { abi, rust, clang } of ANDROID_ABIS) {
    const arch = rust.split('-')[0].replace('armv7', 'arm');
    assert.ok(buildRs.includes(`"${arch}" => "${abi}"`), `build.rs: ${abi}`);
    assert.ok(buildRs.includes(`"${arch}" => "${clang}"`), `build.rs: ${clang}`);
    assert.match(formatjs, new RegExp(`android\\) slices=\\([^)]*${rust}[ )]`), `formatjs-build.sh: ${rust}`);
    assert.match(release, new RegExp(`rustup target add .*${rust}`), `release.yml: ${rust}`);
  }
  assert.ok(buildRs.includes(`const ANDROID_API: u32 = ${answer('api')};`), 'build.rs: API level');
});
