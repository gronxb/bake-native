import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

test('only an explicit iOS module selection may have no tests', ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'registry-ios-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const repo = resolve(import.meta.dirname, '..');
  const registry = join(root, 'registry/modules');
  mkdirSync(join(root, 'tools'));
  copyFileSync(join(repo, 'tools/registry-module-tests.ts'), join(root, 'tools/registry-module-tests.ts'));
  symlinkSync(join(repo, 'packages'), join(root, 'packages'), 'junction');
  mkdirSync(join(registry, 'camera-view'), { recursive: true });
  copyFileSync(join(repo, 'registry/modules/camera-view/module.json'), join(registry, 'camera-view/module.json'));

  // Stop at the process boundary, including for the positive control. No Xcode or simulator is needed.
  writeFileSync(
    join(root, 'capture.mjs'),
    `import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
child.spawnSync = (command) => {
  console.log('spawned ' + command);
  return { status: 73 };
};
syncBuiltinESMExports();`,
  );
  function run(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        './capture.mjs',
        'tools/registry-module-tests.ts',
        '--target',
        'ios',
        '--device',
        'fixture',
        ...args,
      ],
      { cwd: root, encoding: 'utf8' },
    );
    if (result.error) throw result.error;
    return result;
  }

  const selected = run('--module', 'camera-view');
  expect(selected.status, selected.stderr).toBe(0);
  expect(selected.stdout).toContain('no registry module has ios tests');
  const unknown = run('--module', 'unknown');
  expect(unknown.status).toBe(1);
  expect(unknown.stderr).toContain('unknown --module unknown');
  const empty = run();
  for (const result of [selected, unknown, empty]) expect(result.stdout).not.toContain('spawned xcodebuild');

  cpSync(join(repo, 'registry/modules/clipboard'), join(registry, 'clipboard'), { recursive: true });
  const found = run();
  expect(found.status, found.stderr).toBe(73);
  expect(found.stdout).toContain('spawned xcodebuild');
  expect(empty.status).toBe(1);
  expect(empty.stderr).toContain('no iOS test modules found');
});
