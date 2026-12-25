import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'vite';
import { describe, onTestFinished, test } from 'vitest';
import { buildNativeBundle } from '../src/native-build.ts';
import { packageRootOf, staticClosure } from '../src/runtime-chunk.ts';

describe('packageRootOf', () => {
  const manifests: Record<string, string> = {
    '/app': '{"name":"app"}',
    '/app/node_modules/@x/core': '{"name":"@x/core"}',
    '/app/node_modules/@x/core/dist': '{"type":"module"}',
  };
  const root = (id: string) => packageRootOf(id, (dir) => manifests[dir] ?? null);
  test('is the nearest folder whose package.json has a name', () => {
    assert.equal(root('/app/src/App.tsx'), '/app');
    assert.equal(root('/app/node_modules/@x/core/dist/a.js?v=1'), '/app/node_modules/@x/core');
    assert.equal(root('/elsewhere/a.js'), null);
    assert.equal(root('\0virtual'), null);
  });
});

test('staticClosure follows static imports, also in a circle', () => {
  const graph: Record<string, string[]> = { a: ['b', 'c'], b: ['a'], c: ['d'], e: ['a'] };
  assert.deepEqual([...staticClosure('a', (id) => ({ importedIds: graph[id] }))].sort(), ['a', 'b', 'c', 'd']);
});

/** Bundles an app whose modules write their names as they run, and returns them in the order they ran. */
async function order(runtimeDir: string, app: Record<string, string>, resumableVendorSplit = false) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-runtime-chunk-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const ran = (name: string) => `(globalThis.__ran ??= []).push('${name}');\n`;
  const files: Record<string, string> = {
    'app/package.json': '{"name":"app"}',
    'app/entry.js': `import { mount } from 'the-renderer/renderer';\nimport { App } from './src/App.js';\nmount(App);\n`,
    'app/node_modules/the-renderer/package.json': `{"name":"the-renderer","main":"index.js"}`,
    'app/node_modules/the-renderer/renderer.js': `export { mount } from '${runtimeDir}/src/runtime.js';\n`,
    'app/node_modules/the-renderer/index.js': `export { text } from '${runtimeDir}/src/text.js';\n`,
    [`app/${runtimeDir}/package.json`.replace('app/../', '')]: '{"name":"the-core"}',
    [`app/${runtimeDir}/src/runtime.js`.replace('app/../', '')]: `${ran('runtime')}export const mount = (f) => f();\n`,
    [`app/${runtimeDir}/src/text.js`.replace('app/../', '')]: `export const text = (t) => t;\n`,
    ...Object.fromEntries(Object.entries(app).map(([name, code]) => [`app/src/${name}`, ran(name) + code])),
  };
  for (const [name, code] of Object.entries(files)) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, code.replaceAll(`'${runtimeDir}/`, `'${join(dir, 'app', runtimeDir).replaceAll('\\', '/')}/`));
  }
  const chunks = (
    await buildNativeBundle(build as any, {
      root: join(dir, 'app'),
      entryFile: join(dir, 'app/entry.js'),
      rendererEntry: 'the-renderer/renderer',
      isReact: false,
      hmr: false,
      resumableVendorSplit,
      plugins: [],
      define: {},
    })
  ).filter((o: any) => o.type === 'chunk') as any[];
  const modules = new Map<string, any>();
  const run = (fileName: string): any => {
    if (modules.has(fileName)) return modules.get(fileName).exports;
    const module = { exports: {} };
    modules.set(fileName, module);
    const chunk = chunks.find((c) => c.fileName === fileName);
    const require = (spec: string) => run(join(dirname(fileName), spec).replaceAll('\\', '/'));
    new Function('require', 'module', 'exports', 'globalThis', chunk.code)(require, module, module.exports, scope);
    return module.exports;
  };
  const scope: { __ran?: string[] } = {};
  run('app.js');
  return { ran: scope.__ran, files: chunks.map((c) => c.fileName.replace(/-[\w-]{8}\.js$/, '.js')).sort() };
}

const PLAIN = { 'App.js': `import { text } from 'the-renderer';\nexport const App = () => text('a');\n` };
const SHARED = {
  'App.js': `import { text } from 'the-renderer';\nimport { a } from './shared.js';\nexport const load = () => import('./later.js');\nexport const App = () => text(a) + String(load).length;\n`,
  'later.js': `import { text } from 'the-renderer';\nimport { a } from './shared.js';\nexport const later = text(a);\n`,
  'shared.js': `export const a = 'a';\n`,
};

const APART = {
  'App.js': `import { text } from 'the-renderer';\nexport const load = () => import('./later.js');\nexport const App = () => text('a') + String(load).length;\n`,
  'later.js': `export const later = 1;\n`,
};

// As installed packages, and as a checkout of a repository whose packages are linked.
describe.each([
  ['installed', 'node_modules/the-core'],
  ['linked', '../packages/core'],
])('the runtime runs before the app: %s', (_, dir) => {
  test('an app of one file stays one file', async () => {
    assert.deepEqual(await order(dir, PLAIN), { ran: ['runtime', 'App.js'], files: ['app.js'] });
  });
  test('an import() that shares nothing with the start adds no file for the runtime', async () => {
    assert.deepEqual(await order(dir, APART), { ran: ['runtime', 'App.js'], files: ['app.js', 'chunks/later.js'] });
  });
  test('an app that shares a module with an import()', async () => {
    const { ran, files } = await order(dir, SHARED);
    assert.deepEqual(ran, ['runtime', 'shared.js', 'App.js']);
    assert.deepEqual(files, ['app.js', 'chunks/later.js', 'chunks/shared.js', 'chunks/vendor.js']);
  });
  test('an app whose runtime always has its own file', async () => {
    assert.deepEqual(await order(dir, PLAIN, true), {
      ran: ['runtime', 'App.js'],
      files: ['app.js', 'chunks/vendor.js'],
    });
  });
});
