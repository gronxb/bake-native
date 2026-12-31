// tools/check-cargo-dirs.ts: which cargo folder each part of the check builds in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'vitest';
import { cargoDirs, rustAppleDigest } from './check-cargo-dirs.ts';

test('the tools have a result folder and a build folder that no other part uses', () => {
  const { toolsCargo, stageEnv } = cargoDirs('target', 'darwin');
  assert.deepEqual(toolsCargo, {
    CARGO_TARGET_DIR: join('target', 'tools'),
    CARGO_BUILD_BUILD_DIR: join('target', 'tools', 'build'),
  });
  assert.equal(stageEnv['native-tools'], toolsCargo);
  assert.deepEqual(stageEnv['rust-apple'], { CARGO_TARGET_DIR: join('target', 'apple-xcframework') });
});

test('a program of the workspace build has .exe on Windows only', () => {
  assert.equal(cargoDirs('target', 'darwin').debugBinary('bake'), resolve('target', 'debug', 'bake'));
  assert.equal(cargoDirs('target', 'win32').debugBinary('bake'), resolve('target', 'debug', 'bake.exe'));
  assert.equal(cargoDirs('target', 'darwin').profileBinary('bake', 'unit-perf'), resolve('target', 'unit-perf', 'bake'));
  assert.equal(cargoDirs('target', 'win32').profileBinary('bake', 'unit-perf'), resolve('target', 'unit-perf', 'bake.exe'));
  const ciSignal = cargoDirs('target', 'darwin', {
    BAKE_SIGNAL_RUST_PROFILE: 'unit-perf',
    BAKE_SIGNAL_SKIP_RUST_UNIT: '1',
  }).signalCargo;
  assert.deepEqual(ciSignal.profileArgs, ['--profile', 'unit-perf']);
  assert.equal(ciSignal.skipRustUnit, true);
  assert.equal(ciSignal.binary('bake_headless'), resolve('target', 'unit-perf', 'bake_headless'));
  const localSignal = cargoDirs('target', 'darwin', {}).signalCargo;
  assert.deepEqual(localSignal.profileArgs, []);
  assert.equal(localSignal.skipRustUnit, false);
  assert.equal(localSignal.binary('bake_headless'), resolve('target', 'debug', 'bake_headless'));
});

test('rustAppleDigest changes when static libhermes.a changes or switches between static and dynamic', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-rust-apple-digest-'));
  try {
    mkdirSync(join(dir, 'native/rust/crates/bake-abi/src'), { recursive: true });
    mkdirSync(join(dir, 'native/rust/crates/bake-host-gpui/src'), { recursive: true });
    mkdirSync(join(dir, 'native/jsi'), { recursive: true });
    mkdirSync(join(dir, 'tools'), { recursive: true });
    writeFileSync(join(dir, 'native/rust/Cargo.toml'), '[workspace]\n');
    writeFileSync(join(dir, 'native/rust/crates/bake-abi/src/lib.rs'), 'pub fn a() {}\n');
    writeFileSync(join(dir, 'native/rust/crates/bake-host-gpui/src/lib.rs'), 'pub fn g() {}\n');
    writeFileSync(join(dir, 'tools/build-rust-apple.sh'), '#!/bin/sh\n');
    const hermes = join(dir, 'hermes');
    mkdirSync(join(hermes, 'include'), { recursive: true });
    writeFileSync(join(hermes, 'include/hermes.h'), '// h\n');
    const baseEnv = { ...process.env, BAKE_HERMES_ARTIFACTS: hermes, BAKE_RUST_SLICES: 'macos ios-sim' };

    const dynamicHash = rustAppleDigest(dir, baseEnv);
    mkdirSync(join(hermes, 'static/macosx'), { recursive: true });
    mkdirSync(join(hermes, 'static/iphonesimulator'), { recursive: true });
    writeFileSync(join(hermes, 'static/macosx/libhermes.a'), 'v1-mac');
    writeFileSync(join(hermes, 'static/iphonesimulator/libhermes.a'), 'v1-sim');
    const staticV1 = rustAppleDigest(dir, baseEnv);
    assert.notEqual(staticV1, dynamicHash, 'switching dynamic -> static Hermes must bust rustAppleDigest');

    writeFileSync(join(hermes, 'static/macosx/libhermes.a'), 'v2-mac');
    const staticV2 = rustAppleDigest(dir, baseEnv);
    assert.notEqual(staticV2, staticV1, 'changing static libhermes.a bytes must bust rustAppleDigest');

    // Non-Apple crate edits must NOT churn the rust-apple cache key.
    writeFileSync(join(dir, 'native/rust/crates/bake-host-gpui/src/lib.rs'), 'pub fn g() { 1; }\n');
    assert.equal(rustAppleDigest(dir, baseEnv), staticV2, 'non-Apple crate changes must not churn rustAppleDigest');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('steps whose tests run bake build its linter in the tools folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-check-steps-'));
  try {
    const file = join(dir, 'steps.json');
    const check = join(import.meta.dirname, 'check.ts');
    const run = spawnSync(process.execPath, [check, '--full', '--platform', process.platform, '--print-steps', file], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    const steps = Object.values(JSON.parse(readFileSync(file, 'utf8'))).flat() as {
      args?: string[];
      env?: Record<string, string>;
    }[];
    for (const name of ['packages/cli/test/fail-closed.test.ts', 'packages/cli/test/compat.test.ts']) {
      const found = steps.filter((step) => step.args?.includes(name));
      assert.equal(found.length, 1, name);
      assert.match(found[0]!.env?.CARGO_BUILD_BUILD_DIR ?? 'not set', /tools[\\/]build$/, name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
