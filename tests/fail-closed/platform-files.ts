// Platform files (packages/cli/src/platform-files.ts), run by fail-closed.test.ts:
// `import './Screen'` builds Screen.<platform>.tsx before Screen.native.tsx before Screen.tsx on
// each target, through the built CLI, with the first frame baked. The app (platform-files/app)
// has every variant; the test removes variants to reach the fallbacks. Each variant renders
// `platform-file[<variant>]`, so the chosen one is read from the bundle (app.hbc, the web assets)
// and from the baked first frame.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const VARIANTS = ['ios', 'android', 'native', 'macos', 'mac', 'windows', 'web', 'plain'];
const TARGETS = ['web', 'ios', 'android', 'mac', 'windows'];

/** A copy of app/ in a temp directory that resolves @bake-native/react, react and vite from the repo. */
function app(t) {
  const root = mkdtempSync(join(tmpdir(), 'bake-platform-files-'));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(here, 'platform-files/app'), root, { recursive: true });
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  // React DOM for the web build.
  for (const dependency of ['@bake-native/react', 'react', 'react-dom', 'vite']) {
    symlinkSync(join(repo, 'node_modules', dependency), join(root, 'node_modules', dependency), 'junction');
  }
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'platform-files-fixture',
      private: true,
      type: 'module',
      dependencies: { '@bake-native/react': '*', react: '*', vite: '*' },
    }),
  );
  const bin = join(repo, 'packages/cli/dist/bake.js');
  const build = (targets) => {
    const r = spawnSync(process.execPath, [bin, 'build', '--target', targets.join(','), '--json'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    });
    assert.ok(r.stdout, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(r.status, report.ok ? 0 : 1, r.stderr);
    return report;
  };
  const remove = (...variants) => {
    for (const v of variants) rmSync(join(root, 'src', v === 'plain' ? 'Screen.tsx' : `Screen.${v}.tsx`));
  };
  return { root, build, remove };
}

/** The variants whose marker is in `bytes` (Hermes' string table joins strings: the brackets end each). */
const markers = (bytes) => VARIANTS.filter((v) => bytes.includes(Buffer.from(`platform-file[${v}]`)));

/** The variants a target's output names: { bundle, baked } (web: its assets, no bake). */
function chosen(root, target) {
  const dir = join(root, 'dist', target);
  if (target === 'web') {
    const assets = join(dir, 'assets');
    return {
      bundle: [
        ...new Set(
          readdirSync(assets)
            .filter((f) => f.endsWith('.js'))
            .flatMap((f) => markers(readFileSync(join(assets, f)))),
        ),
      ],
    };
  }
  const { files } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const bytecode = Object.keys(files).filter((name) => name.endsWith('.hbc'));
  return {
    bundle: [...new Set(bytecode.flatMap((name) => markers(readFileSync(join(dir, name)))))],
    baked: markers(readFileSync(join(dir, 'frame.baked'))),
  };
}

function expectChosen(report, root, want) {
  for (const target of Object.keys(want)) {
    const r = report.targets[target];
    assert.ok(r.ok, `${target}: ${JSON.stringify([...(r.errors ?? []), ...(r.diagnostics ?? [])])}`);
    const got = chosen(root, target);
    assert.deepEqual(got.bundle, [want[target]], `${target} bundle`);
    if (target !== 'web') assert.deepEqual(got.baked, [want[target]], `${target} baked first frame`);
  }
}

test('platform files: each target builds and bakes its own platform file, then .native, then the plain file', (t) => {
  const { root, build, remove } = app(t);
  // Every variant: the most specific one. Screen.ios.tsx renders SwiftUI, which fails
  // ui-swift-ui-target on Android, Windows and the web if it reaches their bundles.
  expectChosen(build(TARGETS), root, { web: 'web', ios: 'ios', android: 'android', mac: 'macos', windows: 'windows' });
  // mac: .macos, then .mac.
  remove('macos');
  expectChosen(build(['mac']), root, { mac: 'mac' });
  // Without the target files: .native on native targets, the plain file on the web.
  remove('ios', 'android', 'mac', 'windows', 'web');
  expectChosen(build(TARGETS), root, {
    web: 'plain',
    ios: 'native',
    android: 'native',
    mac: 'native',
    windows: 'native',
  });
  // Without .native: the plain file everywhere.
  remove('native');
  expectChosen(build(TARGETS), root, { web: 'plain', ios: 'plain', android: 'plain', mac: 'plain', windows: 'plain' });
}, 130_000);

test('platform files: an ambiguous or missing platform file fails the build at the import', (t) => {
  const { root, build, remove } = app(t);
  // Two files for one platform level.
  writeFileSync(join(root, 'src/Screen.android.ts'), 'export function Screen() { return null; }\n');
  let report = build(['android']);
  assert.equal(report.targets.android.ok, false);
  const [ambiguous] = report.targets.android.errors;
  assert.deepEqual([ambiguous.id, ambiguous.file, ambiguous.line], ['platform-file-ambiguous', 'src/App.tsx', 1]);
  assert.match(
    ambiguous.message,
    /^`\.\/Screen` is ambiguous on android: src\/Screen\.android\.tsx and src\/Screen\.android\.ts .*Instead: .*\(platform-file-ambiguous\)\.$/,
  );
  // Only Android resolves the .android files.
  assert.ok(build(['ios']).targets.ios.ok);
  // Files for other targets only: names the files this target looks for.
  rmSync(join(root, 'src/Screen.android.ts'));
  remove('ios', 'native', 'plain', 'macos', 'mac', 'windows', 'web');
  report = build(['ios']);
  assert.equal(report.targets.ios.ok, false);
  const [missing] = report.targets.ios.errors;
  assert.deepEqual([missing.id, missing.file, missing.line], ['platform-file-missing', 'src/App.tsx', 1]);
  assert.match(
    missing.message,
    /^`\.\/Screen` has no file for ios: only src\/Screen\.android\.tsx exists.*Instead: add src\/Screen\.ios\.tsx, src\/Screen\.native\.tsx, src\/Screen\.tsx.*\(platform-file-missing\)\.$/,
  );
  assert.ok(build(['android']).targets.android.ok);
});

test('platform files: *.web.* allows document.documentElement and document.body while native stays clean', (t) => {
  const { root, build } = app(t);
  writeFileSync(
    join(root, 'src/theme.web.ts'),
    `export function applyWebTheme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark);
  document.body.dataset.theme = dark ? 'dark' : 'light';
}
`,
  );
  writeFileSync(
    join(root, 'src/theme.native.ts'),
    `export function applyWebTheme(_dark: boolean) {}
`,
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { Text, View } from '@bake-native/react';
import { applyWebTheme } from './theme';
export default function App() {
  applyWebTheme(true);
  return <View className="dark"><Text>Theme</Text></View>;
}
`,
  );
  const report = build(['web', 'ios', 'android']);
  for (const target of ['web', 'ios', 'android'] as const) {
    const r = report.targets[target];
    assert.ok(r.ok, `${target}: ${JSON.stringify([...(r.errors ?? []), ...(r.diagnostics ?? [])])}`);
  }
});
