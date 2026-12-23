// tools/check-cargo-dirs.ts: which cargo folder each part of the check builds in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'vitest';
import { cargoDirs } from './check-cargo-dirs.ts';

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
