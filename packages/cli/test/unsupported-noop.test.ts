import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { nativeSpecModules } from '../src/build-bundle.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');

function tempApp(t: any, renderer: 'react' | 'octane' = 'react') {
  const root = mkdtempSync(join(tmpdir(), 'bake-unsupported-noop-'));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'noop-test-app',
      private: true,
      type: 'module',
      dependencies: { [`@bake-native/${renderer}`]: '*', [renderer]: '*', vite: '*' },
    }),
  );
  writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['ios', 'windows', 'web'] };\n");
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [bake, ...args, '--root', root, '--json'], { cwd: repo, encoding: 'utf8' });
  return { root, run };
}

test('Haptics (unsupported: noop) builds cleanly on Windows with zero Haptics requires and links on iOS', (t) => {
  const { root, run } = tempApp(t, 'react');
  const add = spawnSync(
    process.execPath,
    [bake, 'add', 'haptics', '--root', root, '--registry', join(repo, 'registry/r')],
    { cwd: repo, encoding: 'utf8' },
  );
  assert.equal(add.status, 0, add.stdout + add.stderr);
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { Haptics } from '../native/haptics/Haptics.native';
import { Pressable } from '@bake-native/react';
export default function App() {
  return <Pressable onPress={() => Haptics.impact('light')}>Tap</Pressable>;
}
`,
  );

  // Windows has no haptics.rs: check and build succeed with Haptics omitted from manifest.requires.
  const win = run('build', '--target', 'windows');
  assert.equal(win.status, 0, win.stdout + win.stderr);
  const winReport = JSON.parse(win.stdout).targets.windows;
  assert.equal(winReport.ok, true);
  assert.deepEqual(winReport.requires.nativeModules, []);
  assert.deepEqual(winReport.requires.optionalNativeModules ?? [], []);
  assert.equal(winReport.requires.native?.Haptics, undefined);
  assert.deepEqual(winReport.registration.appModules, []);

  // iOS has Haptics.ios.swift: links Haptics and keeps it in manifest.requires.nativeModules.
  const ios = run('build', '--target', 'ios');
  assert.equal(ios.status, 0, ios.stdout + ios.stderr);
  const iosReport = JSON.parse(ios.stdout).targets.ios;
  assert.equal(iosReport.ok, true);
  assert.deepEqual(iosReport.requires.nativeModules, ['Haptics']);
  assert.deepEqual(iosReport.registration.appModules, ['Haptics']);

  // Direct 1-arg getEnforcing('Haptics') (default 'throw') STILL fails closed on Windows even though the spec opts into noop!
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { NativeModuleRegistry } from '@bake-native/react';
import type { Haptics } from '../native/haptics/Haptics.native';
import { Pressable } from '@bake-native/react';
export default function App() {
  return <Pressable onPress={() => NativeModuleRegistry.getEnforcing<Haptics>('Haptics').impact('light')}>Tap</Pressable>;
}
`,
  );
  const directThrow = run('check', '--target', 'windows');
  assert.equal(directThrow.status, 1, directThrow.stdout + directThrow.stderr);
  assert.equal(JSON.parse(directThrow.stdout).targets.windows.errors[0]?.id, 'module-haptics');
});

test('a module without unsupported: noop still fails closed on targets without an implementation', (t) => {
  const { root, run } = tempApp(t, 'react');
  const dir = join(root, 'native/strict-haptics');
  mkdirSync(dir, { recursive: true });
  cpSync(join(repo, 'registry/modules/haptics/Haptics.ios.swift'), join(dir, 'StrictHaptics.ios.swift'));
  writeFileSync(
    join(dir, 'StrictHaptics.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface StrictHaptics extends NativeModule {
  impact(): void;
}
export const StrictHaptics = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<StrictHaptics>('StrictHaptics');
`,
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { StrictHaptics } from '../native/strict-haptics/StrictHaptics.native';
import { Pressable } from '@bake-native/react';
export default function App() {
  return <Pressable onPress={() => StrictHaptics.impact()}>Tap</Pressable>;
}
`,
  );
  const win = run('check', '--target', 'windows');
  assert.equal(win.status, 1, win.stdout + win.stderr);
  const winReport = JSON.parse(win.stdout).targets.windows;
  assert.equal(winReport.errors[0]?.id, 'module-strict-haptics');
});

test('useColorScheme() does not make an app module required on a target that lacks it', (t) => {
  const { root, run } = tempApp(t, 'react');
  const add = spawnSync(
    process.execPath,
    [bake, 'add', 'haptics', '--root', root, '--registry', join(repo, 'registry/r')],
    { cwd: repo, encoding: 'utf8' },
  );
  assert.equal(add.status, 0, add.stdout + add.stderr);
  const dir = join(root, 'native/widget');
  mkdirSync(dir, { recursive: true });
  cpSync(join(repo, 'registry/modules/haptics/Haptics.ios.swift'), join(dir, 'Widget.ios.swift'));
  writeFileSync(
    join(dir, 'Widget.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Widget extends NativeModule {
  impact(): void;
}
export const Widget = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Widget>('Widget');
`,
  );
  const app = (press: string) =>
    writeFileSync(
      join(root, 'src/App.tsx'),
      `import { invoke, NativeModuleRegistry, Pressable, useColorScheme } from '@bake-native/react';
import { Haptics } from '../native/haptics/Haptics.native';
import type { Widget } from '../native/widget/Widget.native';
export default function App() {
  const scheme = useColorScheme();
  function press() {
    Haptics.impact('light');
    ${press}
  }
  return <Pressable onPress={press}>{scheme}</Pressable>;
}
`,
    );

  app("NativeModuleRegistry.get<Widget>('Widget')?.impact();");
  const optional = run('build', '--target', 'windows');
  assert.equal(optional.status, 0, optional.stdout + optional.stderr);
  const report = JSON.parse(optional.stdout).targets.windows;
  assert.deepEqual(report.requires.nativeModules, []);
  assert.deepEqual(report.registration.appModules, []);

  app("invoke('Widget', 'impact');");
  const required = run('check', '--target', 'windows');
  assert.equal(required.status, 1, required.stdout + required.stderr);
  assert.deepEqual(
    JSON.parse(required.stdout).targets.windows.errors.map((e: any) => e.id),
    ['module-widget'],
  );
});

test('nativeSpecModules dev loader emits a lazy Proxy guarding inert keys and forwarding unsupported: noop', () => {
  const plugin = nativeSpecModules(repo, { dev: true });
  const hapticsFile = join(repo, 'registry/modules/haptics/Haptics.native.ts');
  const loaded = plugin.load.handler(hapticsFile);
  assert.ok(loaded && typeof loaded === 'object' && 'code' in loaded);
  const code = loaded.code as string;
  assert.doesNotMatch(code, /import\s*\{[^}]*\bnative\b|\bnative\./);
  assert.match(code, /NativeModuleRegistry\.getEnforcing\("Haptics", \{ unsupported: "noop" \}\)/);
  assert.match(code, /key === 'then'|k === 'then'/);

  // Evaluate the emitted proxy with a mock NativeModuleRegistry to verify inert keys and introspection never call getEnforcing.
  let enforcingCalls = 0;
  let getCalls = 0;
  const mockRegistry = {
    get(name: string) {
      getCalls++;
      assert.equal(name, 'Haptics');
      return null;
    },
    getEnforcing(name: string, opts?: { unsupported?: string }) {
      enforcingCalls++;
      assert.equal(name, 'Haptics');
      assert.deepEqual(opts, { unsupported: 'noop' });
      return { impact: (s: string) => `hit:${s}` };
    },
  };
  const body = code
    .replace(/^import .*$/m, '')
    .replace(/^export const Haptics = /m, 'return ');
  const proxy = new Function('NativeModuleRegistry', body)(mockRegistry);
  assert.equal(proxy.then, undefined);
  assert.equal(proxy.toJSON, undefined);
  assert.equal(proxy.$$typeof, undefined);
  assert.equal(proxy[Symbol.toStringTag], undefined);
  assert.equal('impact' in proxy, false);
  assert.deepEqual(Object.keys(proxy), []);
  assert.equal(Object.getOwnPropertyDescriptor(proxy, 'impact'), undefined);
  assert.equal(enforcingCalls, 0, 'inert reads and introspection must not call getEnforcing');
  assert.ok(getCalls >= 3);
  assert.equal(proxy.impact('light'), 'hit:light');
  assert.equal(enforcingCalls, 1);
});

test('nativeSpecModules dev loader preserves nullIfMissing for an older AppInfo implementation', () => {
  const plugin = nativeSpecModules(repo, { dev: true });
  const loaded = plugin.load.handler(join(repo, 'registry/modules/app-info/AppInfo.native.ts'));
  assert.ok(loaded && typeof loaded === 'object' && 'code' in loaded);
  const body = loaded.code.replace(/^import .*$/m, '').replace(/^export const AppInfo = /m, 'return ');
  const proxy = new Function('NativeModuleRegistry', body)({
    getEnforcing(name: string, options?: { nullIfMissing?: string[] }) {
      assert.equal(name, 'AppInfo');
      assert.deepEqual(options?.nullIfMissing, ['androidApiLevel']);
      return { osVersion: '14', androidApiLevel: null };
    },
  });
  assert.equal(proxy.androidApiLevel, null);
  assert.equal(proxy.osVersion, '14');
});
