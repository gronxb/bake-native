// pnpm exec vitest run tests/e2e/public-folder/public-folder.test.ts
//
// The app's `public/` folder on the web. A file in it has a fixed address, `/<path>`, in `bake dev`
// and in the output of `bake build`: an image source, a CSS url() and a fetch find it in Chromium,
// from React, Octane and a module without a framework.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, onTestFinished, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const bake = join(repo, 'packages/cli/dist/bake.js');
const PICTURE = join(repo, 'docs/logo/web/icon-512.png');

const CSS = `.from-css { width: 40px; height: 40px; background-image: url("/pic.png"); }`;

const REACT = `
import { useEffect, useState } from 'react';
import { Image, Text, View } from '@bake-native/react';
import imported from '../assets/imported.png';
export function App() {
  const [note, setNote] = useState('waiting');
  useEffect(() => {
    let live = true;
    fetch('/note.txt').then(async (r) => { const text = r.status + ' ' + (await r.text()); if (live) setNote(text); });
    return () => { live = false; };
  }, []);
  return (
    <View>
      <Image source={imported} alt="imported" style={{ width: 40, height: 40 }} />
      <Image source={{ uri: '/pic.png' }} alt="public" style={{ width: 40, height: 40 }} />
      <View className="from-css" />
      <Text>{'note: ' + note}</Text>
    </View>
  );
}`;

const OCTANE = `
import { useEffect, useState } from 'octane';
import { Image, Text, View } from '@bake-native/octane';
import imported from '../assets/imported.png';
export function App() @{
  const [note, setNote] = useState('waiting');
  useEffect(() => {
    let live = true;
    fetch('/note.txt').then(async (r) => { const text = r.status + ' ' + (await r.text()); if (live) setNote(text); });
    return () => { live = false; };
  }, []);
  <View>
    <Image source={imported} alt="imported" style={{ width: 40, height: 40 }} />
    <Image source={{ uri: '/pic.png' }} alt="public" style={{ width: 40, height: 40 }} />
    <View class="from-css" />
    <Text>{'note: ' + note}</Text>
  </View>
}`;

// `bake` needs a component to start from; this one renders nothing the test looks at.
const PLAIN_ENTRY = `
import { Text, View } from '@bake-native/octane';
import './plain.js';
export function App() @{ <View><Text>{'entry'}</Text></View> }`;
const PLAIN = `
import imported from '../assets/imported.png';
const image = (alt, src) => Object.assign(document.createElement('img'), { alt, src, width: 40, height: 40 });
const box = Object.assign(document.createElement('div'), { className: 'from-css' });
const note = Object.assign(document.createElement('p'), { textContent: 'note: waiting' });
document.body.append(image('imported', imported), image('public', '/pic.png'), box, note);
fetch('/note.txt').then(async (r) => { note.textContent = 'note: ' + r.status + ' ' + (await r.text()); });
`;

const SOURCES: Record<string, Record<string, string>> = {
  react: { 'src/App.tsx': REACT },
  octane: { 'src/App.tsrx': OCTANE },
  'plain JavaScript': { 'src/App.tsrx': PLAIN_ENTRY, 'src/plain.js': PLAIN },
};

/** The smallest app: only its build output and its dev server are looked at. */
const SMALL = { 'src/App.tsrx': `export function App() @{ <view class="from-css"><text>{'small'}</text></view> }` };

function makeApp(files: Record<string, string>, folder: string | null = 'public'): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-web-files-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  put(root, 'src/styles.css', CSS);
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  mkdirSync(join(root, 'assets'));
  copyFileSync(PICTURE, join(root, 'assets/imported.png'));
  if (folder) {
    put(root, `${folder}/note.txt`, 'hello');
    put(root, `${folder}/robots.txt`, 'User-agent: *\n');
    put(root, `${folder}/.well-known/assetlinks.json`, '[]');
    copyFileSync(PICTURE, join(root, folder, 'pic.png'));
  }
  return root;
}

function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

const env = { ...process.env, NODE_PATH: undefined } as NodeJS.ProcessEnv;

async function build(root: string): Promise<{ code: number | null; log: string; out: string }> {
  const child = spawn(process.execPath, [bake, 'build', '--root', root, '-t', 'web'], { cwd: repo, env });
  let log = '';
  child.stdout.on('data', (c) => (log += c));
  child.stderr.on('data', (c) => (log += c));
  const code = await new Promise<number | null>((done) => child.once('exit', done));
  return { code, log, out: join(root, 'dist/web') };
}

async function buildOk(root: string): Promise<{ out: string; log: string }> {
  const { code, log, out } = await build(root);
  assert.equal(code, 0, log);
  return { out, log };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
};

/** Serves `dir` at `base`, and nothing else: no fallback page. */
async function serve(dir: string, base = '/'): Promise<string> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
    const name = path === base ? 'index.html' : path.slice(base.length);
    try {
      if (!path.startsWith(base)) throw new Error('outside the site');
      const body = readFileSync(join(dir, name));
      res.writeHead(200, { 'content-type': TYPES[extname(name)] ?? 'text/plain' }).end(body);
    } catch {
      res.writeHead(404).end('missing');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  onTestFinished(() => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`;
}

/** Runs `bake dev`; `event` waits for the next event of its JSON log, after the ones it gave before. */
async function dev(root: string) {
  const args = [bake, 'dev', '--json', '--root', root, '-t', 'web', '--port', '0', '--no-devtools'];
  const child = spawn(process.execPath, args, { cwd: repo, env });
  const exited = new Promise((done) => child.once('exit', done));
  onTestFinished(async () => {
    child.kill();
    await exited;
  });
  const events: any[] = [];
  let rest = '';
  let log = '';
  let next = 0;
  let wake = () => {};
  child.stderr.on('data', (c) => (log += c));
  child.stdout.on('data', (c) => {
    log += c;
    const lines = (rest + c).split('\n');
    rest = lines.pop()!;
    events.push(...lines.filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l)));
    wake();
  });
  const event = async (name: string) => {
    const until = Date.now() + 90_000;
    for (;;) {
      const at = events.findIndex((e, i) => i >= next && e.event === name);
      if (at >= 0) {
        next = at + 1;
        return events[at];
      }
      if (Date.now() > until) throw new Error(`no "${name}" event\n${log}`);
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 1000);
        wake = () => (clearTimeout(timer), done());
      });
    }
  };
  const { url } = await event('serve');
  return { url: url as string, event };
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/** What the page shows: the pixel widths of its two pictures, the CSS picture's status and the note. */
async function look(url: string) {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.goto(url);
  await page.waitForFunction(() => /note: (?!waiting)/.test(document.body.innerText), null, { timeout: 30_000 });
  return page.evaluate(async () => {
    const width = async (alt: string) => {
      const image = document.querySelector<HTMLImageElement>(`img[alt="${alt}"]`)!;
      await image.decode().catch(() => {});
      return image.naturalWidth;
    };
    const css = getComputedStyle(document.querySelector('.from-css')!).backgroundImage;
    return {
      imported: await width('imported'),
      image: await width('public'),
      css: (await fetch(/url\("(.*)"\)/.exec(css)![1]!)).status,
      note: /note: (.*)/.exec(document.body.innerText)![1],
    };
  });
}

const ALL_SHOWN = { imported: 512, image: 512, css: 200, note: '200 hello' };

for (const [name, files] of Object.entries(SOURCES)) {
  describe(name, () => {
    test('bake build: the finished page finds its public files', async () => {
      const { out } = await buildOk(makeApp(files));
      assert.deepEqual(await look(await serve(out)), ALL_SHOWN);
      assert.equal(readFileSync(join(out, 'robots.txt'), 'utf8'), 'User-agent: *\n');
      assert.equal(readFileSync(join(out, '.well-known/assetlinks.json'), 'utf8'), '[]');
    }, 180_000);

    test('bake dev: the page finds the same files', async () => {
      const { url, event } = await dev(makeApp(files));
      assert.equal((await event('build')).ok, true);
      assert.deepEqual(await look(url), ALL_SHOWN);
      assert.equal(await (await fetch(new URL('/robots.txt', url))).text(), 'User-agent: *\n');
      assert.equal(await (await fetch(new URL('/.well-known/assetlinks.json', url))).text(), '[]');
    }, 180_000);
  });
}

test('in a subfolder, CSS and imports find their file; an address written in JavaScript does not', async () => {
  const { out } = await buildOk(makeApp(SOURCES.react!));
  assert.deepEqual(await look(await serve(out, '/shop/')), { imported: 512, image: 0, css: 200, note: '404 missing' });
}, 180_000);

describe("the app's own vite.publicDir", () => {
  const config = (publicDir: string) => ({
    ...SMALL,
    'bake.config.ts': `export default { targets: ['web'], vite: { publicDir: ${publicDir} } };`,
  });
  const own = { '"static"': 'a path from the app folder', '__dirname + "/static"': 'an absolute path' };
  for (const [value, what] of Object.entries(own)) {
    test(`${what} replaces public/`, async () => {
      const root = makeApp(config(value.replace('__dirname', 'import.meta.dirname')), 'static');
      put(root, 'public/unused.txt', 'unused');
      const { out } = await buildOk(root);
      assert.equal(readFileSync(join(out, 'note.txt'), 'utf8'), 'hello');
      assert.equal(existsSync(join(out, 'unused.txt')), false);
      const { url, event } = await dev(root);
      assert.equal((await event('build')).ok, true);
      assert.equal(await (await fetch(new URL('/note.txt', url))).text(), 'hello');
      assert.equal((await fetch(new URL('/unused.txt', url))).status, 404);
    }, 180_000);
  }

  test('false turns the folder off', async () => {
    const root = makeApp(config('false'));
    const { out } = await buildOk(root);
    assert.equal(existsSync(join(out, 'note.txt')), false);
    const { url, event } = await dev(root);
    assert.equal((await event('build')).ok, true);
    assert.equal((await fetch(new URL('/note.txt', url))).status, 404);
  }, 180_000);
});

test('no public folder and an empty one give the same output, without a message', async () => {
  const none = await buildOk(makeApp(SMALL, null));
  const root = makeApp(SMALL, null);
  mkdirSync(join(root, 'public'));
  const empty = await buildOk(root);
  assert.deepEqual(listing(empty.out), listing(none.out));
  for (const { log } of [none, empty]) assert.doesNotMatch(log, /public/i);
}, 180_000);

function listing(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String).sort();
}

describe('a public file with the address of an output file', () => {
  test('index.html: build and dev name both files', async () => {
    const root = makeApp({ ...SMALL, 'public/index.html': 'mine' });
    const { code, log, out } = await build(root);
    assert.equal(code, 1, log);
    assert.match(log, /public\/index\.html/);
    assert.match(log, /dist\/web\/index\.html/);
    assert.equal(existsSync(out), false);
    const { event } = await dev(root);
    const round = await event('build');
    assert.equal(round.ok, false);
    assert.match(JSON.stringify(round), /public\/index\.html/);
  }, 180_000);

  test('a bundled asset of the same name: the build names both files', async () => {
    const root = makeApp({
      ...SMALL,
      'src/App.tsrx': `import { Image, View } from '@bake-native/octane';\nimport pic from '../assets/imported.png';\nexport function App() @{ <View><Image source={pic} alt="a" /></View> }`,
    });
    const { out } = await buildOk(root);
    const asset = readdirSync(join(out, 'assets')).find((f) => f.endsWith('.png'))!;
    put(root, `public/assets/${asset}`, 'mine');
    const { code, log } = await build(root);
    assert.equal(code, 1, log);
    assert.ok(log.includes(`public/assets/${asset}`) && log.includes(`dist/web/assets/${asset}`), log);
  }, 180_000);
});

test('bake dev serves a public file added, changed and removed while it runs', async () => {
  const root = makeApp(SMALL, null);
  const { url, event } = await dev(root);
  assert.equal((await event('build')).ok, true);
  const get = async (path: string) => {
    const r = await fetch(new URL(path, url));
    return `${r.status} ${r.ok ? await r.text() : ''}`.trim();
  };
  assert.equal(await get('/late.txt'), '404');
  put(root, 'public/late.txt', 'one');
  await event('build');
  assert.equal(await get('/late.txt'), '200 one');
  put(root, 'public/late.txt', 'two');
  await event('build');
  assert.equal(await get('/late.txt'), '200 two');
  rmSync(join(root, 'public/late.txt'));
  await event('build');
  assert.equal(await get('/late.txt'), '404');
}, 180_000);

test('bake dev serves public/favicon.ico as the build does', async () => {
  const { url, event } = await dev(makeApp({ ...SMALL, 'public/favicon.ico': 'icon' }));
  assert.equal((await event('build')).ok, true);
  assert.equal(await (await fetch(new URL('/favicon.ico', url))).text(), 'icon');
}, 180_000);
