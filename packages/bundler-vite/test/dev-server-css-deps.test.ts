import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, test } from 'vitest';
import { createWebDevServerConfig, createWebDevSession } from '../src/dev-server.ts';
import type { WebDevServerSession } from '../src/types.ts';

// Tailwind's automatic source detection reports every file it scans (native sources, Markdown,
// Gradle scripts) to Vite as a PostCSS `dependency` of the stylesheet. This plugin does the same
// for one file and compiles that file's text into the stylesheet, as Tailwind does with classes.
function scanningPlugin(source: string) {
  return {
    postcssPlugin: 'scan-source',
    Once(root: any, { result }: any) {
      result.messages.push({ type: 'dependency', plugin: 'scan-source', file: source, parent: result.opts.from });
      root.append({ selector: '.scanned', nodes: [{ prop: 'content', value: JSON.stringify(readFileSync(source, 'utf8').trim()) }] });
    },
  };
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function startApp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bake-css-deps-')));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'ios'));
  const swift = join(root, 'ios/App.swift');
  writeFileSync(swift, 'import SwiftUI\nlet tint = "bg-blue-500" // not JavaScript\n');
  writeFileSync(join(root, 'src/main.js'), "import './styles.css';\n");
  writeFileSync(join(root, 'src/styles.css'), '.app { color: red; }\n');

  let handled: (() => void) | undefined;
  const httpServer = createHttpServer();
  const config = createWebDevServerConfig({
    root,
    projectRoot: root,
    publicDir: false,
    cacheDir: join(root, '.vite'),
    isReact: false,
    define: {},
    plugins: [],
    httpServer,
    fsAllow: [root],
    onHotUpdateHandled: () => handled?.(),
  });
  const { createServer } = await import('vite');
  const server = await createServer({
    ...config,
    optimizeDeps: { ...config.optimizeDeps, noDiscovery: true, entries: [] },
    css: { postcss: { plugins: [scanningPlugin(swift)] } },
  });
  const session: WebDevServerSession = createWebDevSession(server);
  cleanup = async () => {
    await session.close();
    httpServer.close();
    rmSync(root, { recursive: true, force: true });
  };
  const hotUpdate = (file: string) =>
    new Promise<void>((done) => {
      handled = done;
      session.emitFileChange(file);
    });
  return { root, swift, session, hotUpdate };
}

describe('createWebDevSession.walkModules with PostCSS dependencies', () => {
  test('does not load a file the stylesheet only depends on as a page module', async () => {
    const { root, swift, session } = await startApp();
    const { errors, ids } = await session.walkModules(['/src/main.js']);
    assert.deepEqual(
      errors.map((e) => String(e?.message ?? e)),
      [],
    );
    const base = root.split(sep).join('/');
    assert.deepEqual([...ids].sort(), [`${base}/src/main.js`, `${base}/src/styles.css`]);
    assert.ok(!ids.has(swift.split(sep).join('/')));
    assert.equal(session.isImported(join(root, 'src/styles.css')), true);
  });

  test('recompiles and hot-updates the stylesheet when a scanned source changes', async () => {
    const { swift, session, hotUpdate } = await startApp();
    assert.deepEqual((await session.walkModules(['/src/main.js'])).errors, []);
    assert.match((await session.transformModule('/src/styles.css'))!.code, /bg-blue-500/);

    writeFileSync(swift, 'import SwiftUI\nlet tint = "bg-red-500"\n');
    session.onFileChange(swift);
    assert.deepEqual((await session.walkModules(['/src/main.js'])).errors, []);
    const css = (await session.transformModule('/src/styles.css'))!.code;
    assert.match(css, /bg-red-500/);
    assert.doesNotMatch(css, /bg-blue-500/);

    session.resetHotStats();
    await hotUpdate(swift);
    assert.deepEqual(session.getHotStats(), { updates: 1, reload: false });
  });
});
