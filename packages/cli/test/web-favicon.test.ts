// pnpm exec vitest run packages/cli/test/web-favicon.test.ts
//
// The web target's favicon: `bake build -t web` links app.icon as an emitted, hashed asset (and an
// empty favicon without app.icon), and `bake dev -t web` serves the icon its page links. Either
// way the browser makes no /favicon.ico request that ends in a 404.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');
const ICON = join(repo, 'docs/logo/web/icon-512.png');

function tempApp(config?: string) {
  const root = mkdtempSync(join(tmpdir(), 'bake-favicon-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'assets'));
  copyFileSync(ICON, join(root, 'assets/icon.png'));
  writeFileSync(
    join(root, 'src/App.tsrx'),
    "import { Text } from '@bake-native/octane';\nexport function App() @{\n  <Text>{'favicon'}</Text>\n}\n",
  );
  if (config) writeFileSync(join(root, 'bake.config.ts'), config);
  return root;
}

function buildWeb(root: string) {
  const result = spawnSync(process.execPath, [bake, 'build', '--root', root, '-t', 'web', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH: undefined },
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return readFileSync(join(root, 'dist/web/index.html'), 'utf8');
}

// app settings need a native target; the builds here are web only.
const WITH_ICON = `export default { targets: ['web', 'android'], app: { appId: 'com.example.favicon', icon: './assets/icon.png' } };`;

const iconHref = (html: string) => html.match(/<link rel="icon"[^>]*href="([^"]+)"/)?.[1];

test('bake build -t web links app.icon as a hashed asset it emits', () => {
  const root = tempApp(WITH_ICON);
  const href = iconHref(buildWeb(root));
  assert.ok(href, 'the built page has no <link rel="icon">');
  assert.match(href, /^\.\/assets\/favicon-[\w-]+\.png$/);
  assert.deepEqual(readFileSync(join(root, 'dist/web', href)), readFileSync(ICON));
});

test('bake build -t web without app.icon links an empty favicon (no /favicon.ico request)', () => {
  const root = tempApp();
  assert.equal(iconHref(buildWeb(root)), 'data:,');
  assert.equal(existsSync(join(root, 'dist/web/favicon.ico')), false);
});

test('bake dev -t web serves the icon its page links, before and after the first build', async () => {
  const root = tempApp(WITH_ICON);
  const child = spawn(process.execPath, [bake, 'dev', '--json', '--root', root, '-t', 'web', '--port', '0'], {
    cwd: repo,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise((r) => child.once('exit', r));
  onTestFinished(async () => {
    child.kill('SIGINT');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    child.kill();
  });
  let out = '';
  let err = '';
  child.stderr.on('data', (c) => (err += c));
  const event = (pred: (e: any) => boolean) =>
    new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out\n${out}\n${err}`)), 90_000);
      const look = () => {
        for (const line of out.split('\n')) {
          if (!line.trim().startsWith('{')) continue;
          const e = JSON.parse(line);
          if (pred(e)) {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            return resolve(e);
          }
        }
      };
      const onData = (c: Buffer) => {
        out += c;
        look();
      };
      child.stdout.on('data', onData);
      look();
    });
  const { url } = await event((e) => e.event === 'serve');
  const check = async () => {
    const href = iconHref(await (await fetch(url)).text());
    assert.ok(href, 'the dev page has no <link rel="icon">');
    const icon = await fetch(new URL(href, url));
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await icon.arrayBuffer()), readFileSync(ICON));
    // A browser that asks for /favicon.ico anyway gets the icon, not a 404.
    assert.equal((await fetch(new URL('/favicon.ico', url))).status, 200);
  };
  await check(); // the waiting page, possibly
  await event((e) => e.event === 'build' && e.ok);
  await check();
}, 180_000);
