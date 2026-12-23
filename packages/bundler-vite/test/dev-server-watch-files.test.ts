// pnpm exec vitest run packages/bundler-vite/test/dev-server-watch-files.test.ts
//
// `walkModules` loads what the page loads: every module an import names, however it is written,
// and no file that a plugin only watches for a module.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'vite';
import { describe, onTestFinished, test } from 'vitest';
import { createWebDevServerConfig, createWebDevSession } from '../src/dev-server.ts';

/** An app in `app/` below a new folder; `plugins` get the folder above it, which the server may not read. */
async function startApp(files: Record<string, string>, plugins: (above: string) => any[] = () => [], folder = '') {
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'bake-watch-files-')));
  const above = join(temp, folder);
  const root = join(above, 'app');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(above, path)), { recursive: true });
    writeFileSync(join(above, path), text);
  }
  const httpServer = createHttpServer();
  const config = createWebDevServerConfig({
    root,
    projectRoot: root,
    publicDir: false,
    cacheDir: join(root, '.vite'),
    isReact: false,
    define: {},
    plugins: plugins(above),
    httpServer,
    fsAllow: [root],
    onHotUpdateHandled: () => {},
  });
  const session = createWebDevSession(
    await createServer({ ...config, optimizeDeps: { ...config.optimizeDeps, noDiscovery: true, entries: [] } }),
  );
  onTestFinished(async () => {
    await session.close();
    httpServer.close();
    rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const walk = async () => {
    const { errors, ids } = await session.walkModules(['/src/main.js']);
    return {
      errors: errors.map((e) => String(e?.message ?? e)),
      ids: [...ids].map((id) => id.replace(`${root.replaceAll('\\', '/')}/`, '')).sort(),
    };
  };
  return { above, root, session, walk };
}

const watches = (file: string) => ({
  name: 'watch-manifest',
  transform(this: any, _: string, id: string) {
    if (id.endsWith('.js')) this.addWatchFile(file);
  },
});

test('does not load a file a plugin only watches, inside or outside what the server may read', async () => {
  const { walk } = await startApp(
    {
      'manifest.json': '{ not JSON',
      'app/own.json': '{ not JSON',
      'app/src/main.js': "import './b.js';\n",
      'app/src/b.js': '',
    },
    (above) => [watches(join(above, 'manifest.json')), { ...watches(join(above, 'app/own.json')), name: 'watch-own' }],
  );
  assert.deepEqual(await walk(), { errors: [], ids: ['src/b.js', 'src/main.js'] });
  // The second walk answers from the server's cache.
  assert.deepEqual(await walk(), { errors: [], ids: ['src/b.js', 'src/main.js'] });
});

const IMPORTS: [string, string, string][] = [
  ['a static import', "import './broken.js';", 'broken.js'],
  ['a re-export', "export * from './broken.js';", 'broken.js'],
  ['a dynamic import', "import('./broken.js');", 'broken.js'],
  ['a dynamic import with a query', "import('./broken.js?part=1');", 'broken.js'],
  ['a dynamic import of a path with a space', "import('./my screens/broken.js');", 'my screens/broken.js'],
  ['a dynamic import of a path with other letters', "import('./화면 é/broken.js');", '화면 é/broken.js'],
  ['a dynamic import of a path with a quote', `import("./it's/broken.js");`, "it's/broken.js"],
  ['a dynamic import of a path with a percent sign', "import('./50%25/broken.js');", '50%25/broken.js'],
  ['a glob import', "import.meta.glob('./screens/*.js');", 'screens/broken.js'],
];

test.for(IMPORTS)('reports the error of a module behind %s', async ([, source, file]) => {
  const { walk } = await startApp({ 'app/src/main.js': source, [`app/src/${file}`]: "import './missing.js';\n" });
  const { errors } = await walk();
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /missing\.js/);
});

test('reports the error of a module a watched file is too, once a module imports it', async () => {
  const { walk } = await startApp(
    { 'app/src/main.js': "import data from './data.json';\n", 'app/src/data.json': '{ not JSON' },
    (above) => [watches(join(above, 'app/src/data.json'))],
  );
  assert.equal((await walk()).errors.length, 1);
});

test('reports the error of a virtual module', async () => {
  const { walk } = await startApp({ 'app/src/main.js': "import('virtual:page');\n" }, () => [
    {
      name: 'virtual-page',
      resolveId: (id: string) => (id === 'virtual:page' ? '\0virtual:page' : undefined),
      load: (id: string) => (id === '\0virtual:page' ? "import '/src/missing.js';" : undefined),
    },
  ]);
  const { errors } = await walk();
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /missing\.js/);
});

// Vite names a module inside the project by its path below the root, one outside by `/@fs/` and
// its whole path.
const PLACES: [string, string, string][] = [
  ['in the project', './broken.js', 'app/src/broken.js'],
  ['in the project, with a query', './broken.js?part=1', 'app/src/broken.js'],
  ['outside the project', '../../lib/broken.js', 'lib/broken.js'],
  ['outside the project, with a query', '../../lib/broken.js?part=1', 'lib/broken.js'],
];

describe.each(['my projects', '내 프로젝트', "it's é"])('below a folder named %s', (folder) => {
  test.for(PLACES)('reports the error of a module %s', async ([, specifier, file]) => {
    for (const source of [`import '${specifier}';`, `import('${specifier}');`]) {
      const { walk } = await startApp(
        { 'app/src/main.js': source, [file]: "import './missing.js';\n" },
        () => [],
        folder,
      );
      const { errors } = await walk();
      assert.equal(errors.length, 1, source);
      assert.match(errors[0]!, /missing\.js/);
    }
  });
});

// Vite writes such an import as `./data.json?import&part=1`: the module's own URL is not in the code.
test('loads a module whose URL Vite changes before its query', async () => {
  const { walk } = await startApp({
    'app/src/main.js': "import './data.json?part=1';\n",
    'app/src/data.json': '{}',
  });
  assert.deepEqual(await walk(), { errors: [], ids: ['src/data.json?part=1', 'src/main.js'] });
});

// BakeNative sets the base to `/`, and a plugin can still change it. Vite then writes it before
// each URL in the code, but not in the module's own URL.
test.for(PLACES)('with another base, reports the error of a module %s', async ([, specifier, file]) => {
  for (const source of [`import '${specifier}';`, `import('${specifier}');`]) {
    const { session, walk } = await startApp({ 'app/src/main.js': source, [file]: "import './missing.js';\n" }, () => [
      { name: 'other-base', config: () => ({ base: '/preview/' }) },
    ]);
    const { errors } = await walk();
    assert.equal(errors.length, 1, source);
    assert.match(errors[0]!, /missing\.js/);
    assert.match((await session.transformModule('/src/main.js'))!.code, /"\/preview\//, source);
  }
});
