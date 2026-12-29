// Which calls count: every one that the update brings, wherever it is in the bundle, and all members of a module when
// the build cannot tell which one a call means.
import { releaseCheck } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import { app, build, packageFor } from './update-members-support.ts';

test.concurrent('a call in a lazy chunk and in an npm package counts, one in a worker cannot reach a native module', async () => {
  const { android } = await build(['android'], {
    'src/App.tsx': app(
      'Linking',
      "void Linking.openURL('https://a.b'); void import('./later').then((m) => m.later()); new Worker(new URL('./work.ts', import.meta.url), { type: 'module' }); start();",
      "import { start } from 'links';\n",
    ),
    'src/later.ts':
      "import { Linking } from '@bake-native/react';\nexport const later = () => Linking.openSettings();\n",
    'src/work.ts':
      "import { NativeModuleRegistry } from '@bake-native/core';\nself.onmessage = () => { NativeModuleRegistry.getEnforcing<any>('Linking').openNotificationSettings(); };\n",
    'node_modules/links/package.json': '{"name":"links","version":"1.0.0","type":"module","main":"index.js"}',
    'node_modules/links/index.js':
      "import { Linking } from '@bake-native/react';\nexport const start = () => Linking.getInitialURL();\n",
  });
  expect(android.manifest.requires.moduleMembers).toEqual({ Linking: ['getInitialURL', 'openSettings', 'openURL'] });
}, 120_000);

test.concurrent.each([
  ['a computed name', "const name = Date.now() ? 'openURL' : 'canOpenURL';\nvoid Linking[name]('https://a.b');", 5],
  ['the whole object', 'globalThis.keep = Linking;', 4],
])(
  '%s requires every member, and the refusal names the place',
  async (_, body, line) => {
    const { ios } = await build(['ios'], { 'src/App.tsx': app('Linking', body) });
    const members = ['canOpenURL', 'getInitialURL', 'openSettings', 'openURL'];
    expect(ios.manifest.requires.moduleMembers).toEqual({ Linking: members });
    expect(ios.manifest.requires.unclearMembers).toEqual([{ module: 'Linking', file: 'src/App.tsx', line }]);
    const { reasons } = releaseCheck(
      { ...ios.manifest, hermesBytecode: 1 },
      packageFor('ios', { Linking: ['openURL'] }),
    );
    expect(reasons.join('\n')).toMatch(new RegExp(`src/App.tsx:${line}.*Write the member's name`, 's'));
    expect(reasons.join('\n')).toContain('`Linking.openSettings`');
  },
  120_000,
);

// Nobody can ask an app from 0.13.0 which members such a module has, so `hasNative` is no guard for it.
test.concurrent('`hasNative` on a phone counts for our own members, not for a module that the app brings', async () => {
  const phones = ['ios', 'android'] as const;
  const guarded = (name: string) => {
    const [module, member] = name.split('.');
    return `if (hasNative('${name}')) NativeModuleRegistry.getEnforcing<any>('${module}').${member}();`;
  };
  const built = await build(phones, {
    'src/App.tsx': app(
      'NativeModuleRegistry, hasNative',
      ['Share.share', 'Linking.openShop', 'Shop.open'].map(guarded).join('\n'),
    ),
    // The app's copy of `Linking`. `Shop` is only a handler in the native app.
    'native/linking/Linking.native.ts':
      "import type { NativeModule } from '@bake-native/core';\nexport interface Linking extends NativeModule { openURL(url: string): void; openShop(): void }\n",
    'native/linking/LinkingModule.swift':
      'final class LinkingModule: LinkingSpec {\n  func openURL(url: String) throws {}\n  func openShop() throws {}\n}\n',
    'native/linking/LinkingModule.kt':
      'class LinkingModule : LinkingSpec() {\n  override fun openURL(url: String) {}\n  override fun openShop() {}\n}\n',
  });
  for (const target of phones) {
    const { manifest, warnings } = built[target];
    expect(manifest.requires.moduleMembers).toBeUndefined();
    expect(warnings.filter((line) => /Share|Linking|Shop/.test(line))).toEqual([]);
    const pkg = packageFor(target, null);
    pkg.provides.native = { ...manifest.requires.native };
    pkg.provides.nativeModules = ['Shop'];
    const refusals = () => releaseCheck({ ...manifest, hermesBytecode: 1 }, pkg).reasons;
    expect(refusals()).toEqual([]);
    delete pkg.provides.native['Linking.openShop'];
    expect(refusals()).toEqual(['native.Linking.openShop: the package no longer provides it']);
  }
}, 120_000);
