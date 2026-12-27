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
