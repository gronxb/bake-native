// A native part the app installed or owns is in its binary, used by today's JavaScript or not: an
// over-the-air update brings JavaScript only, so it could never bring the part later.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addModules } from '@bake-native/codegen';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GPUI_BUILTIN_METHODS, inspectDesktopCustomRequirements } from '../src/desktop-host-plan.ts';
import { selectDesktopReferencedModules } from '../src/dev/desktop-runner.ts';
import { packageManifest } from '../src/package.ts';
import { bake, repo } from './native-link-support.ts';

const NATIVE = ['ios', 'android', 'mac', 'windows'] as const;

/** An app that installed modules and views and owns a view, and whose screen uses none of them. */
describe('an app that uses none of its native parts yet', () => {
  let root: string;
  let report: any;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'bake-installed-parts-'));
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    await addModules(['kv-storage', 'store-review', 'haptics', 'enriched-markdown'], {
      root,
      targets: [...NATIVE, 'web'],
      registry: join(repo, 'registry/r'),
    });
    cpSync(join(repo, 'examples/native-view/native/views'), join(root, 'native/views'), { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'installed-parts',
        private: true,
        type: 'module',
        dependencies: { '@bake-native/react': '*', react: '*', vite: '*' },
        bakenative: { views: { Swatch: { apple: 'native/views/apple' } } },
      }),
    );
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, 'src/App.tsx'),
      `import { Text } from '@bake-native/react';
export default function App() {
  return <Text>Nothing native yet</Text>;
}
`,
    );
    const built = spawnSync(
      process.execPath,
      [bake, 'build', '--root', root, '--target', [...NATIVE, 'web'].join(','), '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(built.status, 0, built.stdout + built.stderr);
    report = JSON.parse(built.stdout);
  }, 180_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  // Haptics has no Windows implementation. That is an error only where the bundle calls it.
  for (const target of NATIVE)
    test(`${target}: every installed module with an implementation is registered`, () => {
      const want = target === 'windows' ? ['KvStorage', 'StoreReview'] : ['Haptics', 'KvStorage', 'StoreReview'];
      expect([...report.targets[target].registration.appModules].sort()).toEqual(want);
    });

  test('android: the native dependencies of an installed module are linked', () => {
    const gradle = readFileSync(join(root, '.bake/native/android/build.gradle.kts'), 'utf8');
    expect(gradle).toContain('com.google.android.play:review:');
  });

  // The two ways a view gets into an app: native/<name> (bake add, bake view new) and native/views.
  for (const [target, file] of [
    ['ios', 'Sources/BakeNativeAppModules/BakeNativeAppModules.swift'],
    ['android', 'src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt'],
  ] as const)
    test(`${target}: an installed view is registered`, () => {
      expect(readFileSync(join(root, '.bake/native', target, file), 'utf8')).toContain('"EnrichedMarkdown"');
    });

  test('ios: a view of native/views is registered', () => {
    expect(report.targets.ios.registration.views).toContain('Swatch');
  });

  test('`requires` still says what the bundle uses', () => {
    for (const target of NATIVE) {
      const { requires } = report.targets[target];
      expect(requires.nativeModules ?? []).toEqual([]);
      expect(requires.native).toBeUndefined();
      expect(requires.views ?? {}).toEqual({});
    }
  });
});

describe('the prebuilt desktop hosts', () => {
  const manifest = { requires: { nativeModules: [], optionalNativeModules: [], native: {}, views: { Other: '0' } } };

  for (const target of ['mac', 'windows'] as const) {
    test(`${target}: a module of the app that no call names is in the plugin`, () => {
      const plan = inspectDesktopCustomRequirements({ target, manifest, availablePluginModules: ['KvStorage'] });
      expect(plan.pluginModules).toEqual(['KvStorage']);
    });

    test(`${target}: a view of the app that no screen renders is in the host`, () => {
      const plan = inspectDesktopCustomRequirements({
        target,
        manifest,
        availablePluginModules: [],
        customViews: [
          {
            name: 'gauge',
            viewName: 'Gauge',
            files: [{ path: 'gauge.rs', text: 'pub fn definition() -> ViewDefinition {}' }],
          },
        ],
      });
      expect(plan.customViews).toEqual(['Gauge']);
    });
  }

  test('no member of a built-in module makes a plugin necessary', () => {
    const members = Object.fromEntries(
      builtinSpecs().flatMap(([name, list]) => list.map((member) => [`${name}.${member}`, 'signature'])),
    );
    expect(selectDesktopReferencedModules({ requires: { native: members } })).toEqual([]);
  });
});

/** Clipboard, Linking and Share are in every host: each needs every member of their specs. */
describe('the modules every host has', () => {
  const source = (path: string) => readFileSync(join(repo, path), 'utf8');
  const android = source('native/android/bakenative/src/main/kotlin/com/bakenative/BakeViewHostModules.kt');
  const ios = source('native/uikit/Sources/BakeUIKitHostModules.swift');
  const desktopCalls = source('native/rust/crates/bake-host-gpui/src/platform.rs');
  const desktopRuntime = source('native/rust/crates/bake-host-gpui/src/host/runtime/hermes.rs');
  /** The members of a built-in module that the desktop runtime lets JavaScript call. */
  const desktopAllowed = (name: string) =>
    new RegExp(`\\("${name}",\\s*&\\[([^\\]]*)\\]`).exec(desktopRuntime.replace(/\(\s+"/g, '("'))?.[1] ?? '';

  const hosts: Record<string, (name: string, member: string) => boolean> = {
    android: (name, member) => android.includes(`"${name}.${member}"`),
    ios: (name, member) => ios.includes(`"${name}.${member}"`),
    // A desktop member is written in three places: what the build knows, what JavaScript may call, and the call.
    'desktop build': (name, member) => GPUI_BUILTIN_METHODS[name]?.has(member) === true,
    'desktop runtime': (name, member) => desktopAllowed(name).includes(`"${member}"`),
    'desktop host': (name, member) => desktopCalls.includes(`("${name}", "${member}")`),
  };
  for (const [host, has] of Object.entries(hosts))
    test(`${host} has every member of Clipboard, Linking and Share`, () => {
      const all = builtinSpecs().flatMap(([name, members]) => members.map((m) => [name, m] as const));
      expect(all.length).toBeGreaterThan(0);
      expect(all.filter(([name, m]) => !has(name, m)).map((pair) => pair.join('.'))).toEqual([]);
    });

  test('a build unit names sources that exist', () => {
    const support = JSON.parse(readFileSync(join(repo, 'packages/core/src/native-support.json'), 'utf8'));
    const units = Object.entries<any>({ ...support.modules, ...support.views }).flatMap(([name, { build }]) =>
      [build?.apple?.sources, build?.android?.dir].filter(Boolean).map((path) => `${name}: ${path}`),
    );
    expect(units.filter((u) => !existsSync(join(repo, u.split(': ')[1]!)))).toEqual([]);
  });

  test('a package says that it provides them', () => {
    const pkg: any = { name: 'Shop', id: 'shop', version: '1.0.0', nativeBuild: 0, specs: [], thirdParty: [] };
    const { provides } = packageManifest(pkg, { requires: { modules: [], views: {} } } as any);
    expect(provides.modules).toEqual(['Clipboard', 'Linking', 'Share']);
  });
});

/** [module, members] of the built-in modules, read from the specs `bake add` installs. */
function builtinSpecs(): [string, string[]][] {
  return (['Clipboard', 'Linking', 'Share'] as const).map((name) => {
    const spec = readFileSync(join(repo, 'registry/modules', name.toLowerCase(), `${name}.native.ts`), 'utf8');
    const body = new RegExp(`export interface ${name} extends NativeModule \\{([\\s\\S]*?)\\n\\}`).exec(spec)![1]!;
    return [name, [...body.matchAll(/^ {2}(\w+)\(/gm)].map((m) => m[1]!)];
  });
}
