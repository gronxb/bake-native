import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build, type Plugin } from 'vite';
import { test } from 'vitest';
import { signalStyles } from './signal-styles.ts';

const src = join(import.meta.dirname, '../src').replaceAll('\\', '/');
const APP = '\0app';

async function bundle(code: string, release: boolean) {
  const app: Plugin = {
    name: 'app',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === APP) return id;
      return importer === APP ? this.resolve(id, src + '/index.js', { skipSelf: true }) : null;
    },
    load: (id) => (id === APP ? code : null),
  };
  const output = await build({
    root: src,
    configFile: false,
    logLevel: 'silent',
    define: { 'import.meta.env.BAKE_TARGET': '"ios"', __BAKE_DEV__: 'false' },
    plugins: [...(release ? [signalStyles() as Plugin] : []), app],
    build: {
      write: false,
      minify: false,
      target: 'esnext',
      rollupOptions: { input: APP, preserveEntrySignatures: 'strict', output: { format: 'es' } },
    },
  });
  const chunks = (Array.isArray(output) ? output : [output]).flatMap((item) => ('output' in item ? item.output : []));
  const text = chunks.map((chunk) => (chunk.type === 'chunk' ? chunk.code : '')).join('\n');
  return { text, run: () => import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`) };
}

const style = `import { octaneStyle } from ${JSON.stringify(src + '/style.js')};`;
const plain = `${style} export const value = octaneStyle([{ width: 1 }, { opacity: 0.5 }]);`;

test('a release build without octane/signals has no binder', async () => {
  const { text, run } = await bundle(plain, true);
  assert.doesNotMatch(text, /StyleBinding = class/);
  assert.deepEqual({ ...(await run()).value }, { width: 1, opacity: 0.5 });
});

test('every other build has the binder', async () => {
  assert.match((await bundle(plain, false)).text, /StyleBinding = class/);
});

test.each(['octane/signals', 'octane/signals/client'])('an import of %s brings the binder', async (id) => {
  const { text, run } = await bundle(
    `${style} import { createScope } from 'octane/signals'; import * as all from '${id}';
     export const names = Object.keys(all).length;
     const style$ = createScope({ scopeKey: 'test' }).signal$(null, { width: 2 });
     export const value = octaneStyle([{ width: 1, height: 1 }, style$]).get();`,
    true,
  );
  assert.equal(text.match(/StyleBinding = class/g)!.length, 1);
  const app = await run();
  assert.ok(app.names > 0);
  assert.deepEqual({ ...app.value }, { width: 2, height: 1 });
});

test('a side effect import is enough: a module of the app can still make a signal', async () => {
  assert.match((await bundle(`import 'octane/signals'; ${plain}`, true)).text, /StyleBinding = class/);
});
