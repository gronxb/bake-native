// node --test tests/e2e/system-modules    (pnpm --filter @bake-native/e2e-tests system-modules)
//
// The web implementations of the registry modules clipboard, linking and share
// (registry/modules/<name>/*.web.ts) in a real browser (Playwright Chromium): its async clipboard, the execCommand fallback, new
// tabs, URL events, and the Web Share API with its clipboard fallback. The page is bundled by
// plain Vite (no BAKE_TARGET define) from index.html + page.js, served from localhost (a secure
// context). It starts headless and must: that browser keeps a clipboard of its own, one with a window uses the
// clipboard of the person at the computer (measured on macOS and Windows, hosted run 51908978937).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { afterAll as after, beforeAll as before, describe, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
let out, server, origin, browser;

before(async () => {
  out = mkdtempSync(join(tmpdir(), 'bake-system-modules-'));
  await build({
    root: here,
    base: './',
    configFile: false,
    logLevel: 'silent',
    build: { outDir: join(out, 'dist'), emptyOutDir: true, target: 'es2022', reportCompressedSize: false },
  });
  const types = { '.html': 'text/html', '.js': 'text/javascript' };
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const body = readFileSync(join(out, 'dist', path === '/' ? 'index.html' : path));
      res.writeHead(200, { 'content-type': types[extname(path) || '.html'] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://localhost:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  server?.close();
  if (out) rmSync(out, { recursive: true, force: true });
});

/** A fresh context and page (clipboard permissions granted unless `permissions: []`). */
async function open({ permissions = ['clipboard-read', 'clipboard-write'], init, path = '/' } = {}) {
  const context = await browser.newContext({ permissions });
  // Other origins a test opens never reach the network.
  await context.route('https://example.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>example</p>' }),
  );
  const page = await context.newPage();
  if (init) await page.addInitScript(init);
  await page.goto(origin + path);
  await page.waitForFunction(() => globalThis.mods);
  return { context, page };
}

/** Runs `fn` (a page function source) from a click: a user gesture. */
async function tap(page, fn) {
  await page.evaluate(`globalThis.onTap = ${fn}; globalThis.tapResult = null;`);
  await page.click('#tap');
  return page.evaluate(() => globalThis.tapResult);
}

const run = (page, fn) => page.evaluate(`globalThis.mods.settle(${fn})`);

describe('Clipboard', () => {
  test('writeText then readText round-trips through the clipboard of the browser', async () => {
    const { context, page } = await open();
    const text = 'bakenative 🐙 clipboard ' + Date.now();
    assert.deepEqual(await run(page, `() => mods.Clipboard.writeText(${JSON.stringify(text)})`), { ok: true });
    assert.deepEqual(await run(page, '() => mods.Clipboard.readText()'), { ok: true, value: text });
    // The browser's own API sees the same text (it is the browser's clipboard, not a JS copy).
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
    await context.close();
  });

  test('writeText falls back to execCommand("copy") without navigator.clipboard', async () => {
    const { context, page } = await open({
      init: () => Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined, configurable: true }),
    });
    const text = 'fallback ' + Date.now();
    assert.deepEqual(await tap(page, `() => mods.Clipboard.writeText(${JSON.stringify(text)})`), { ok: true });
    // readText has no fallback: reading needs the async API.
    const read = await run(page, '() => mods.Clipboard.readText()');
    assert.equal(read.code, 'E_FAILED');
    // A second page (with the API) reads what the fallback copied.
    const other = await context.newPage();
    await other.goto(origin);
    assert.equal(await other.evaluate(() => navigator.clipboard.readText()), text);
    await context.close();
  });

  test('readText without the permission rejects with E_PERMISSION', async () => {
    const { context, page } = await open({ permissions: [] });
    const r = await run(page, '() => mods.Clipboard.readText()');
    assert.equal(r.ok, false);
    assert.equal(r.code, 'E_PERMISSION', r.message);
    await context.close();
  });
});

describe('Linking', () => {
  test('openURL opens an http(s) URL in a new tab without an opener', async () => {
    const { context, page } = await open();
    const popup = context.waitForEvent('page');
    assert.deepEqual(await tap(page, `() => mods.Linking.openURL('https://example.com/docs?q=1')`), { ok: true });
    const tab = await popup;
    await tab.waitForLoadState();
    assert.equal(tab.url(), 'https://example.com/docs?q=1');
    assert.equal(await tab.evaluate(() => window.opener), null);
    assert.equal(page.url(), origin + '/'); // the app stays where it was
    await context.close();
  });

  test('openURL hands other schemes to the browser through location', async () => {
    const { context, page } = await open();
    // The navigations the page asks for (an external protocol never becomes a request).
    const cdp = await context.newCDPSession(page);
    await cdp.send('Page.enable');
    const asked = [];
    cdp.on('Page.frameRequestedNavigation', (e) => asked.push(e.url));
    for (const url of ['mailto:hello@example.com?subject=Hi', 'myapp://pair?code=42']) {
      assert.deepEqual(await tap(page, `() => mods.Linking.openURL(${JSON.stringify(url)})`), { ok: true });
    }
    await page.waitForTimeout(100);
    assert.deepEqual(asked, ['mailto:hello@example.com?subject=Hi', 'myapp://pair?code=42']);
    assert.equal(page.url(), origin + '/'); // the browser hands them off; the app stays
    assert.equal(await page.evaluate(() => typeof globalThis.mods), 'object');
    assert.equal(context.pages().length, 1);
    await context.close();
  });

  test('openURL rejects a blocked tab with E_PERMISSION and bad URLs with E_ARGUMENT', async () => {
    const { context, page } = await open();
    const blocked = await tap(
      page,
      `() => { const real = window.open; window.open = () => null;
      return mods.Linking.openURL('https://example.com/').finally(() => { window.open = real; }); }`,
    );
    assert.deepEqual([blocked.ok, blocked.code], [false, 'E_PERMISSION']);
    for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'not a url', '']) {
      const r = await run(page, `() => mods.Linking.openURL(${JSON.stringify(url)})`);
      assert.deepEqual([r.ok, r.code], [false, 'E_ARGUMENT'], url);
    }
    await context.close();
  });

  test('canOpenURL', async () => {
    const { context, page } = await open();
    const r = await page.evaluate(() =>
      Promise.all(
        ['https://example.com', 'mailto:a@example.com', 'javascript:alert(1)', 'nope'].map((u) =>
          mods.Linking.canOpenURL(u),
        ),
      ),
    );
    assert.deepEqual(r, [true, true, false, false]);
    // Not a string: the spec's type, so an E_ARGUMENT rejection as on the hosts (not false).
    assert.deepEqual(await run(page, '() => mods.Linking.canOpenURL(7)'), {
      ok: false,
      code: 'E_ARGUMENT',
      message: 'Linking.canOpenURL: argument 0: expected string, got number 7',
    });
    await context.close();
  });

  test('getInitialURL is the page URL', async () => {
    const { context, page } = await open({ path: '/?from=link#start' });
    assert.equal(await page.evaluate(() => mods.Linking.getInitialURL()), `${origin}/?from=link#start`);
    assert.equal(await page.evaluate(() => mods.Linking.getInitialURLSync()), `${origin}/?from=link#start`);
    await context.close();
  });
});

// Web Share stubbed in the page (headless Chromium has no share sheet to drive): records the
// data and settles as `mode` says.
const stubShare = (mode) => `(() => { const calls = []; globalThis.shareCalls = calls;
  Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => true });
  Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async (d) => { calls.push(d);
    if (${JSON.stringify(mode)} === 'dismiss') throw new DOMException('Share canceled', 'AbortError');
    if (${JSON.stringify(mode)} === 'deny') throw new DOMException('Must be handling a user gesture', 'NotAllowedError'); } }); })()`;

describe('Share', () => {
  test('share uses navigator.share and resolves shared', async () => {
    const { context, page } = await open({ init: stubShare('ok') });
    const r = await tap(
      page,
      `() => mods.Share.share({ title: 'BakeNative', text: 'Look', url: 'https://example.com/a b' })`,
    );
    assert.deepEqual(r, { ok: true, value: { action: 'shared' } });
    assert.deepEqual(await page.evaluate(() => globalThis.shareCalls), [
      { title: 'BakeNative', text: 'Look', url: 'https://example.com/a%20b' },
    ]);
    await context.close();
  });

  test('a dismissed sheet resolves dismissed; a refused one rejects E_FAILED', async () => {
    let { context, page } = await open({ init: stubShare('dismiss') });
    assert.deepEqual(await tap(page, `() => mods.Share.share({ text: 'x' })`), {
      ok: true,
      value: { action: 'dismissed' },
    });
    await context.close();
    ({ context, page } = await open({ init: stubShare('deny') }));
    const r = await tap(page, `() => mods.Share.share({ text: 'x' })`);
    assert.deepEqual([r.ok, r.code], [false, 'E_FAILED']);
    await context.close();
  });

  test('without navigator.share the text and URL are copied (action copied)', async () => {
    const { context, page } = await open({
      init: () => {
        delete Navigator.prototype.share;
        delete Navigator.prototype.canShare;
      },
    });
    assert.equal(await page.evaluate(() => typeof navigator.share), 'undefined');
    const r = await tap(
      page,
      `() => mods.Share.share({ title: 'T', text: 'Read this', url: 'https://example.com/post' })`,
    );
    assert.deepEqual(r, { ok: true, value: { action: 'copied' } });
    // (on Windows line breaks can come back as CRLF)
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copied.replace(/\r\n/g, '\n'), 'Read this\nhttps://example.com/post');
    await context.close();
  });

  test('nothing to share rejects E_ARGUMENT', async () => {
    const { context, page } = await open({ init: stubShare('ok') });
    for (const d of [{}, { title: 'only a title' }]) {
      const r = await run(page, `() => mods.Share.share(${JSON.stringify(d)})`);
      assert.deepEqual([r.ok, r.code], [false, 'E_ARGUMENT'], JSON.stringify(d));
    }
    assert.deepEqual(await page.evaluate(() => globalThis.shareCalls), []);
    await context.close();
  });
});

// The generated web glue (generated/<Name>Spec.js, `node tools/native-specs.ts`) checks every
// call against the spec before the web implementation runs, with the native hosts' messages.
describe('arguments the spec does not allow', () => {
  test("reject with E_ARGUMENT and the hosts' message, before the implementation runs", async () => {
    const { context, page } = await open({ init: stubShare('ok') });
    const calls = {
      'mods.Clipboard.writeText(1)': 'Clipboard.writeText: argument 0: expected string, got number 1',
      'mods.Clipboard.readText(true)': 'Clipboard.readText: expected no arguments, got 1',
      'mods.Linking.openURL()': 'Linking.openURL: argument 0: expected string, got undefined',
      "mods.Share.share({ text: 'x', url: 5 })":
        'Share.share: argument 0: ShareContent: field "url" expected string, got number 5',
      "mods.Share.share('x')":
        'Share.share: argument 0: expected { title?: string | null; text?: string | null; url?: string | null }, got string "x"',
    };
    for (const [call, message] of Object.entries(calls)) {
      // Async members reject (a promise, never a throw), as on the hosts.
      assert.equal(
        await page.evaluate(`(() => { try { return ${call} instanceof Promise; } catch { return false; } })()`),
        true,
        call,
      );
      assert.deepEqual(await run(page, `() => ${call}`), { ok: false, code: 'E_ARGUMENT', message }, call);
    }
    assert.deepEqual(await page.evaluate(() => globalThis.shareCalls), []);
    await context.close();
  });
});
