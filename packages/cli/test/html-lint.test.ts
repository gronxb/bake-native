import { join } from 'node:path';
import { checkElement } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import { webPlugins } from '../src/build-web.ts';

test('web check reports shared app markup before lowering, excluding browser overrides and dependencies', () => {
  const root = process.cwd();
  const { plugins, checks } = webPlugins(
    { root, out: root, checkOnly: true },
    root,
    { build: async () => {}, parseAst: () => {}, postcss: () => {} },
    'build',
  );
  const plugin = plugins.find((p) => p?.name === 'bake-shared-html');
  for (const file of ['App.tsx', 'App.tsrx', 'App.web.tsx', 'node_modules/lib/App.tsx', '.bake/App.tsx']) {
    plugin.transform.handler('const app =\n  <div />;', join(root, file));
  }
  expect(checks?.errors).toEqual(
    ['App.tsx', 'App.tsrx'].map((file) => ({
      file,
      line: 2,
      column: 3,
      ...checkElement('div', [], [], 'android')[0],
    })),
  );
});
