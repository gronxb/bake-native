import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createViteTools, nativeResolveConfig } from '@bake-native/bundler-vite';
import { test } from 'vitest';

// The `node` condition of @bake-native/react/renderer has no `mount`: only Node tests take it.
test('a native bundle resolves the React renderer entry that has mount', async () => {
  const root = join(import.meta.dirname, '../../testing-react');
  const entry = '\0native-entry';
  const { build } = await createViteTools(undefined, import.meta.url);
  const renderer: string[] = [];
  const out: any = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: nativeResolveConfig(true, 'ios'),
    plugins: [
      {
        name: 'native-entry',
        resolveId: (id: string) => (id === entry ? id : undefined),
        load: (id: string) =>
          id === entry ? "import { mount } from '@bake-native/react/renderer'; mount(globalThis.App);" : undefined,
        moduleParsed: ({ id }: { id: string }) => {
          if (/\/react\/src\/renderer/.test(id.replaceAll('\\', '/'))) renderer.push(id.split(/[\\/]/).pop()!);
        },
      },
    ],
    build: { write: false, minify: false, rollupOptions: { input: entry } },
  });
  assert.deepEqual(renderer, ['renderer.js']);
  const { code } = [out].flat()[0].output[0];
  assert.match(code, /mountNative\(App, reactRenderer\)/);
});
