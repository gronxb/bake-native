// The modules `bake build` records in manifest.json `requires.modules` for the fixture apps in
// tests/native-modules/apps (`// modules:` header), and `bake native link` over several bundles.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { apps, bake, repo, tmp } from './native-link-support.ts';

/** `bake build --target <targets> --json` of a fixture app in a temp copy. */
function buildApp(t, name, targets) {
  const root = tmp(t, `bake-native-link-${name}-`);
  cpSync(join(apps, name), root, { recursive: true });
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const r = spawnSync(process.execPath, [bake, 'build', '--root', root, '--target', targets.join(','), '--json'], {
    cwd: repo,
    encoding: 'utf8',
  });
  let report;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    assert.fail(`${name}: no JSON report\n${r.stdout}\n${r.stderr}`);
  }
  return { root, report };
}

// About 160 s on Linux in CI. A busy Windows PC took about 400 s, so it can time out there.
test('bake build records exactly the first-party modules each app uses, and generates their registration', { timeout: 240_000 }, (t) => {
  for (const name of readdirSync(apps).sort()) {
    const text = readFileSync(join(apps, name, 'src/App.tsrx'), 'utf8');
    const header = text.match(/modules:\s*(.+)/)[1].trim();
    const want =
      header === '(none)'
        ? []
        : header
            .split(/[\s,]+/)
            .filter(Boolean)
            .sort();
    const hasOwned = existsSync(join(apps, name, 'native'));
    const wantRuntime = hasOwned ? [] : want;
    const targets = ['ios', 'mac'];
    const { root, report } = buildApp(t, name, targets);
    for (const target of targets) {
      const r = report.targets[target];
      assert.ok(r?.ok, `${name} (${target}): ${(r?.diagnostics ?? []).join('\n')}`);
      const manifest = JSON.parse(readFileSync(join(root, 'dist', target, 'manifest.json'), 'utf8'));
      assert.deepEqual(manifest.requires.modules, wantRuntime, `${name} (${target}) requires.modules`);
      assert.deepEqual(r.registration.modules, wantRuntime);
      // The host has the built-in modules; the registration has the app's own copies.
      if (hasOwned) {
        const nativeMods = [...new Set(Object.keys(manifest.requires.native ?? {}).map((k) => k.split('.')[0]))].sort();
        assert.deepEqual(nativeMods, want, `${name} (${target}) requires.native owned modules`);
      }
      const swift = readFileSync(
        join(root, '.bake/native', target, 'Sources/BakeNativeAppModules/BakeNativeAppModules.swift'),
        'utf8',
      );
      assert.match(
        swift,
        new RegExp(`names: \\[String\\] = \\[${(hasOwned ? want : []).map((n) => `"${n}"`).join(', ')}\\]`),
        `${name} (${target}) registration`,
      );
    }
  }
});

test('bake native link: the union of several bundles, unchanged on a second run', (t) => {
  const share = buildApp(t, 'share', ['android']);
  const direct = buildApp(t, 'none', ['android']);
  for (const { report } of [share, direct]) assert.ok(report.ok, (report.targets.android.diagnostics ?? []).join('\n'));
  const out = join(share.root, 'host-modules');
  const args = [
    bake,
    'native',
    'link',
    '--root',
    share.root,
    '--target',
    'android',
    '--bundle',
    'dist/android',
    '--bundle',
    join(direct.root, 'dist/android'),
    '--out',
    out,
  ];
  const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr);
  // build.gradle.kts, BakeNativeAppModules.kt, min-sdk, BakeNativeBundleModules.kt, the app's Share
  // (native/share, bake add share: copied) and its contract. Owned registry modules are tracked in
  // requires.native (not requires.modules).
  assert.match(first.stdout, /android: no built-in modules called; app modules Share \(6 written\)/);
  const second = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.match(second.stdout, /android: no built-in modules called; app modules Share \(unchanged\)/);
  // A bundle for another target is refused.
  writeFileSync(join(out, 'x.json'), '{}');
  const wrong = spawnSync(
    process.execPath,
    [bake, 'native', 'link', '--root', share.root, '--target', 'ios', '--bundle', 'dist/android', '--out', out],
    { encoding: 'utf8' },
  );
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stderr + wrong.stdout, /targets android, not ios/);
});
