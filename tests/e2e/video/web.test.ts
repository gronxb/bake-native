// node --test tests/e2e/video    (pnpm --filter @bake-native/e2e-tests video)
//
// The built-in <video> on the web (examples/video, built with `bake build --target web`): the
// browser's own element, the same markup native targets lay out in the core and play with the
// platform player: attributes, the poster (a bundle asset), media events read from event.target,
// and the ref's play() / pause() / currentTime. The clip is a 2 s silent WAV the test serves (no codec or network dependence).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { afterAll as after, beforeAll as before, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const app = join(repo, 'examples/video');
const SECONDS = 2;
let out, server, origin, browser;

/** A silent mono 8 kHz 16-bit PCM WAV of `seconds`. */
function wav(seconds) {
  const rate = 8000;
  const data = rate * seconds * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  return b;
}

before(async () => {
  out = mkdtempSync(join(tmpdir(), 'bake-video-web-'));
  const r = spawnSync(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', app, '--target', 'web', '--out', out],
    { cwd: repo, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `bake build --target web:\n${r.stdout}\n${r.stderr}`);
  const clip = wav(SECONDS);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/clip.wav') {
      // Byte ranges, so the media is seekable.
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (!m) {
        res
          .writeHead(200, { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': clip.length })
          .end(clip);
        return;
      }
      const start = m[1] ? Number(m[1]) : clip.length - Number(m[2]);
      const end = m[1] && m[2] ? Math.min(Number(m[2]), clip.length - 1) : clip.length - 1;
      res
        .writeHead(206, {
          'content-type': 'audio/wav',
          'accept-ranges': 'bytes',
          'content-length': end - start + 1,
          'content-range': `bytes ${start}-${end}/${clip.length}`,
        })
        .end(clip.subarray(start, end + 1));
      return;
    }
    try {
      const body = readFileSync(join(out, 'web', path === '/' ? 'index.html' : path));
      res.writeHead(200, { 'content-type': types[extname(path) || '.html'] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
  // --in-process-gpu: on macOS 27 the headless shell's out-of-process GPU never finishes setting up
  // media elements, so the <video> never loads (see tests/e2e/bake-studio/web.ts).
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--in-process-gpu'] });
});

after(async () => {
  await browser?.close();
  server?.close();
  if (out) rmSync(out, { recursive: true, force: true });
});

const text = (page, id) => page.locator(`[data-testid="${id}"]`).innerText();

test('<video>: attributes, poster, media events with the target state, play() / pause() / currentTime', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/?src=/clip.wav`);
  const video = page.locator('video[data-testid="video"]');
  await video.waitFor();

  // The element as written: attributes, the poster as a bundle asset, CSS width 320px.
  const el = await video.evaluate((e) => ({
    muted: e.muted,
    loop: e.loop,
    paused: e.paused,
    controls: e.controls,
    playsInline: e.playsInline,
    preload: e.preload,
    poster: e.getAttribute('poster'),
    label: e.getAttribute('aria-label'),
    fit: getComputedStyle(e).objectFit,
    width: e.getBoundingClientRect().width,
  }));
  assert.deepEqual(
    {
      muted: el.muted,
      loop: el.loop,
      paused: el.paused,
      controls: el.controls,
      playsInline: el.playsInline,
      preload: el.preload,
      label: el.label,
      fit: el.fit,
      width: el.width,
    },
    {
      muted: true,
      loop: false,
      paused: true,
      controls: false,
      playsInline: true,
      preload: 'auto',
      label: 'Sample video',
      fit: 'contain',
      width: 320,
    },
  );
  assert.match(el.poster, /^\.\/assets\/poster\.[0-9a-f]{8}\.png$/, 'the poster is a hashed bundle asset');

  // loadedmetadata: the app reads event.target (an audio clip: no picture).
  await page.waitForFunction(() => document.querySelector('[data-testid="info"]')?.textContent?.includes(' s'));
  assert.equal(await text(page, 'info'), `0×0, ${SECONDS.toFixed(1)} s`);

  // play(): a Promise; playback moves the time the app shows from timeupdate.
  await page.click('[data-testid="play"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="log"]')?.textContent?.includes('play ok'));
  await page.waitForFunction(() => parseFloat(document.querySelector('[data-testid="time"]').textContent) > 0.4);
  // pause(): the time stops moving.
  await page.click('[data-testid="pause"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="log"]')?.textContent?.includes('pause ok'));
  assert.equal(await video.evaluate((e) => e.paused), true);
  const t1 = await video.evaluate((e) => e.currentTime);
  await page.waitForTimeout(400);
  assert.equal(await video.evaluate((e) => e.currentTime), t1, 'paused');

  // currentTime = 1: the position moves there.
  await page.click('[data-testid="seek"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="log"]')?.textContent?.includes('seek ok'));
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 1) < 0.01);

  // The toggle plays to the end: pause, then ended (the app's event line keeps the order).
  await page.click('[data-testid="toggle"]');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="log"]')?.textContent?.includes('ended'),
    null,
    { timeout: 10_000 },
  );
  const events = await text(page, 'events');
  assert.match(events, /^loadedmetadata\b/, events);
  assert.match(events, /play timeupdate pause/, events);
  assert.match(events, /pause ended$/, events);
  // object-fit follows the app's state.
  await page.click('[data-testid="fit"]');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('video')).objectFit === 'cover');
  assert.deepEqual(errors, []);
  await page.close();
});
