// bake native: types from the specs and from hosts' schemas (the union of several), the views a
// host wrote, and the module scaffold. The generator itself: native-specs.test.ts.
import assert from 'node:assert/strict';
import { readViewSpec } from '@bake-native/codegen';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));

function run(args) {
  const env = { ...process.env };
  delete env.NODE_ENV;
  const r = spawnSync(process.execPath, [bake, ...args], { encoding: 'utf8', env });
  return { ...r, out: r.stdout + r.stderr };
}

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-native-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('native types: several schemas give the union; a member must agree everywhere', (t) => {
  const root = tmp(t);
  const ios = {
    version: 1,
    modules: [
      {
        name: 'M',
        members: [
          {
            name: 'a',
            kind: 'function',
            parameters: [{ name: 'x', type: 'number', optional: false }],
            returns: 'string',
          },
          { name: 'onlyIos', kind: 'constant', parameters: [], returns: 'number' },
        ],
      },
    ],
  };
  const android = {
    version: 1,
    modules: [
      {
        name: 'M',
        members: [
          { name: 'a', kind: 'function', parameters: [{ type: 'number', optional: false }], returns: 'string' },
        ],
      },
      { name: 'Droid', members: [{ name: 'b', kind: 'asyncFunction', parameters: [], returns: 'void' }] },
    ],
  };
  writeFileSync(join(root, 'ios.json'), JSON.stringify(ios));
  writeFileSync(join(root, 'android.json'), JSON.stringify(android));
  let r = run(['native', 'types', '--root', root, '--schema', 'ios.json', '--schema', 'android.json']);
  assert.equal(r.status, 0, r.out);
  const dts = readFileSync(join(root, 'src/native.d.ts'), 'utf8');
  assert.match(dts, /from \.\.\/ios\.json \+ \.\.\/android\.json/);
  assert.match(dts, /a\(x: number\): string;/);
  assert.match(dts, /\/\*\* Only in ios\.json\. \*\/\n\s+readonly onlyIos: number;/);
  assert.match(dts, /Droid: \{\n\s+\/\*\* Only in android\.json\. \*\/\n\s+b\(\): Promise<void>;/);
  android.modules[0].members[0].returns = 'number';
  writeFileSync(join(root, 'android.json'), JSON.stringify(android));
  r = run(['native', 'types', '--root', root, '--schema', 'ios.json', '--schema', 'android.json']);
  assert.notEqual(r.status, 0);
  assert.match(
    r.out,
    /native\.M\.a differs between ios\.json \(function\(number\)->string\) and android\.json \(function\(number\)->number\)/,
  );
});

test('native types: the views a host wrote (schema version 2) are checked against their specs', (t) => {
  const root = tmp(t);
  const video = readViewSpec(
    readFileSync(new URL('../../core/src/views/Video.native.ts', import.meta.url), 'utf8'),
    'Video.native.ts',
  );
  assert.ok(video.name === 'Video');
  // Written out: the files in packages/core/src/views/generated have it too, and installed hosts keep theirs.
  const signature = 'acc4c6092ddcd2d4';
  assert.equal(video.signature, signature);
  const ios = { version: 2, modules: [], views: [{ name: 'Video', signature }] };
  const windows = { version: 2, modules: [], views: [{ name: 'Video', signature }] };
  writeFileSync(join(root, 'ios.json'), JSON.stringify(ios));
  writeFileSync(join(root, 'windows.json'), JSON.stringify(windows));
  writeFileSync(join(root, 'android.json'), JSON.stringify({ version: 1, modules: [] }));
  let r = run(['native', 'types', '--root', root, '--schema', 'ios.json', '--schema', 'windows.json']);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /views Video/);
  assert.match(readFileSync(join(root, 'src/native.d.ts'), 'utf8'), /\/\/   Video acc4c6092ddcd2d4\n/);
  r = run(['native', 'types', '--root', root, '--schema', 'ios.json', '--schema', 'android.json']);
  assert.equal(r.status, 0, r.out);
  assert.match(
    readFileSync(join(root, 'src/native.d.ts'), 'utf8'),
    /\/\/   Video acc4c6092ddcd2d4 \(only in ios\.json\)/,
  );
  // Two hosts built from different versions of the spec.
  windows.views[0].signature = '0000000000000000';
  writeFileSync(join(root, 'windows.json'), JSON.stringify(windows));
  r = run(['native', 'types', '--root', root, '--schema', 'ios.json', '--schema', 'windows.json']);
  assert.notEqual(r.status, 0);
  assert.match(
    r.out,
    /native view Video differs between ios\.json \(signature acc4c6092ddcd2d4\) and windows\.json \(0000000000000000\)/,
  );
  // One host built from another version of the spec than the app has.
  r = run(['native', 'types', '--root', root, '--schema', 'windows.json']);
  assert.notEqual(r.status, 0);
  assert.match(
    r.out,
    /Video: the host implements signature 0000000000000000, @bake-native\/core\/views\/Video\.native\.ts is acc4c6092ddcd2d4/,
  );
  // A view no spec declares.
  writeFileSync(
    join(root, 'ios.json'),
    JSON.stringify({ version: 2, modules: [], views: [{ name: 'Gauge', signature }] }),
  );
  r = run(['native', 'types', '--root', root, '--schema', 'ios.json']);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /Gauge: the host provides it, but no spec declares it/);
});

test('native new: a spec and an implementation of its contract per target, with tests', (t) => {
  const dir = tmp(t);
  const r = run(['native', 'new', 'Clipboard', '--kotlin-package', 'com.acme.app', '--root', dir]);
  assert.equal(r.status, 0, r.out);
  const mod = join(dir, 'native/clipboard');
  assert.deepEqual(readdirSync(mod).sort(), [
    'Clipboard.kt',
    'Clipboard.native.ts',
    'Clipboard.swift',
    'Clipboard.web.ts',
    'ClipboardTest.kt',
    'ClipboardTests.swift',
    'clipboard.rs',
  ]);
  assert.match(
    readFileSync(join(mod, 'Clipboard.native.ts'), 'utf8'),
    /export const Clipboard = \/\* @__PURE__ \*\/ NativeModuleRegistry\.getEnforcing<Clipboard>\('Clipboard'\);/,
  );
  assert.match(
    readFileSync(join(mod, 'Clipboard.swift'), 'utf8'),
    /public final class ClipboardModule: ClipboardSpec \{/,
  );
  const kt = readFileSync(join(mod, 'Clipboard.kt'), 'utf8');
  assert.match(kt, /^package com\.acme\.app$/m);
  assert.match(kt, /class ClipboardModule : ClipboardSpec\(\)/);
  assert.match(readFileSync(join(mod, 'ClipboardTest.kt'), 'utf8'), /ClipboardModule\(\)\.invoke\("hello", "Ada"\)/);
  assert.match(readFileSync(join(mod, 'clipboard.rs'), 'utf8'), /impl ClipboardSpec for ClipboardModule \{/);
  assert.match(readFileSync(join(mod, 'Clipboard.web.ts'), 'utf8'), /const web: Clipboard = \{/);
  // The spec is ready for bake native types.
  const types = run(['native', 'types', '--root', dir]);
  assert.equal(types.status, 0, types.out);
  assert.match(
    readFileSync(join(dir, 'src/native.d.ts'), 'utf8'),
    /Clipboard: \{\n\s+readonly version: string;\n\s+hello\(name: string\): string;\n\s+later\(ms: number, value: string\): Promise<string>;/,
  );
  assert.match(run(['native', 'new', 'Clipboard', '--root', dir]).out, /exists/);
  assert.match(
    run(['native', 'new', 'X', '--platform', 'android', '--kotlin-package', 'Bad-Pkg', '--root', dir]).out,
    /Kotlin package/,
  );
  const only = tmp(t);
  assert.equal(run(['native', 'new', 'Haptic', '--platform', 'windows', '--root', only]).status, 0);
  assert.deepEqual(readdirSync(join(only, 'native/haptic')).sort(), ['Haptic.native.ts', 'haptic.rs']);
});

test('the checked-in files that the specs generate are current', () => {
  const r = spawnSync(process.execPath, [join(repo, 'tools/native-specs.ts'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('direct spec import: tsc infers types without native/ in include, and bake build/check wires web and native targets', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'dir');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'native/clipboard'), { recursive: true });
  mkdirSync(join(root, 'native/haptics'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'spec-import-app',
      private: true,
      type: 'module',
      dependencies: {
        '@bake-native/react': `file:${join(repo, 'packages/react')}`,
        react: '^19.0.0',
        'react-dom': '^19.0.0',
      },
    }),
  );
  // Notice: tsconfig only includes "src/use.ts" (no native/, no src/native.d.ts).
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      extends: join(repo, 'packages/react/tsconfig.native.json'),
      compilerOptions: { strict: true },
      include: ['src/use.ts', 'src/Bad.ts'],
    }),
  );
  writeFileSync(join(root, 'bake.config.ts'), `export default { targets: ['web', 'ios', 'windows'] };\n`);
  writeFileSync(
    join(root, 'native/clipboard/Clipboard.native.ts'),
    readFileSync(join(repo, 'registry/modules/clipboard/Clipboard.native.ts'), 'utf8'),
  );
  writeFileSync(
    join(root, 'native/clipboard/Clipboard.web.ts'),
    readFileSync(join(repo, 'registry/modules/clipboard/Clipboard.web.ts'), 'utf8'),
  );
  writeFileSync(
    join(root, 'native/clipboard/Clipboard.ios.swift'),
    readFileSync(join(repo, 'registry/modules/clipboard/Clipboard.ios.swift'), 'utf8'),
  );
  writeFileSync(
    join(root, 'native/clipboard/clipboard.rs'),
    readFileSync(join(repo, 'registry/modules/clipboard/clipboard.rs'), 'utf8'),
  );
  writeFileSync(
    join(root, 'native/haptics/Haptics.native.ts'),
    readFileSync(join(repo, 'registry/modules/haptics/Haptics.native.ts'), 'utf8'),
  );
  writeFileSync(
    join(root, 'native/haptics/Haptics.web.ts'),
    readFileSync(join(repo, 'registry/modules/haptics/Haptics.web.ts'), 'utf8'),
  );
  writeFileSync(
    join(root, 'native/haptics/Haptics.ios.swift'),
    readFileSync(join(repo, 'registry/modules/haptics/Haptics.ios.swift'), 'utf8'),
  );
  writeFileSync(
    join(root, 'src/use.ts'),
    [
      "import { NativeModuleRegistry } from '@bake-native/react';",
      "import { Clipboard } from '../native/clipboard/Clipboard.native';",
      "import { Haptics, type ImpactStyle } from '../native/haptics/Haptics.native';",
      '',
      'export async function copyAndTap(): Promise<string | null> {',
      '  const style: ImpactStyle = "light";',
      '  await Clipboard.writeText("hello");',
      '  const text: string | null = await Clipboard.readText();',
      '  NativeModuleRegistry.get<Haptics>("Haptics")?.impact(style);',
      '  if (import.meta.env.BAKE_TARGET === "ios") Haptics.selection();',
      '  return text;',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    [
      "import { copyAndTap } from './use';",
      "import { Pressable } from '@bake-native/react';",
      'export function App() {',
      '  return <Pressable onPress={() => { void copyAndTap(); }}>Copy</Pressable>;',
      '}',
      '',
    ].join('\n'),
  );

  // 1) TypeScript infers Clipboard, Haptics, and ImpactStyle directly from the specs.
  const tsc = join(repo, 'node_modules/.bin/tsc');
  let r = spawnSync(tsc, ['--noEmit', '-p', join(root, 'tsconfig.json')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  // Type errors on spec-imported calls are caught by tsc.
  writeFileSync(
    join(root, 'src/Bad.ts'),
    [
      "import { Clipboard } from '../native/clipboard/Clipboard.native';",
      "import { Haptics } from '../native/haptics/Haptics.native';",
      'void Clipboard.writeText(123);',
      'Haptics.impact("not-a-style");',
    ].join('\n'),
  );
  r = spawnSync(tsc, ['--noEmit', '-p', join(root, 'tsconfig.json')], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /TS2345/);
  rmSync(join(root, 'src/Bad.ts'));

  // 2) bake build --target web succeeds and bundles the spec binding cleanly.
  r = run(['build', '--root', root, '--target', 'web']);
  assert.equal(r.status, 0, r.out);

  // 3) bake check on ios and windows passes because Haptics is optional via get() / target-branched on windows.
  r = run(['check', '--root', root, '--target', 'ios,windows']);
  assert.equal(r.status, 0, r.out);

  // 3b) Even if a spec omits /* @__PURE__ */, dead BAKE_TARGET branches still tree-shake cleanly on windows.
  const hapticsSpecPath = join(root, 'native/haptics/Haptics.native.ts');
  const originalHapticsSpec = readFileSync(hapticsSpecPath, 'utf8');
  writeFileSync(hapticsSpecPath, originalHapticsSpec.replace('/* @__PURE__ */ ', ''));
  r = run(['check', '--root', root, '--target', 'windows']);
  assert.equal(r.status, 0, r.out);
  // The registry spec opts into a no-op on Windows. The next two checks need a module without that option.
  const strictHapticsSpec = originalHapticsSpec.replace(/, \{\s*unsupported: 'noop',\s*\}/, '');
  assert.notEqual(strictHapticsSpec, originalHapticsSpec);
  writeFileSync(hapticsSpecPath, strictHapticsSpec);

  // 4) An unguarded spec-imported call fails closed on windows at the exact line in src/App.tsx.
  writeFileSync(
    join(root, 'src/App.tsx'),
    [
      "import { Haptics } from '../native/haptics/Haptics.native';",
      "import { Pressable } from '@bake-native/react';",
      'export function App() {',
      '  return <Pressable onPress={() => Haptics.impact("light")}>Tap</Pressable>;',
      '}',
      '',
    ].join('\n'),
  );
  r = run(['check', '--root', root, '--target', 'windows']);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /src\/App\.tsx:4:.*module-haptics/);

  // 5) Guarding an enforced spec binding with hasNative() still fails closed on windows
  //    (top-level getEnforcing throws at module init; use NativeModuleRegistry.get instead).
  writeFileSync(
    join(root, 'src/App.tsx'),
    [
      "import { hasNative } from '@bake-native/react';",
      "import { Haptics } from '../native/haptics/Haptics.native';",
      "import { Pressable } from '@bake-native/react';",
      'export function App() {',
      '  return <Pressable onPress={() => { if (hasNative("Haptics")) Haptics.impact("light"); }}>Tap</Pressable>;',
      '}',
      '',
    ].join('\n'),
  );
  r = run(['check', '--root', root, '--target', 'windows']);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /src\/App\.tsx:5:.*module-haptics/);
  assert.match(r.out, /NativeModuleRegistry\.get<Haptics>\('Haptics'\)/);
});
