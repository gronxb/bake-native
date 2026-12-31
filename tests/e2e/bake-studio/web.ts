#!/usr/bin/env node
// Bake Inspector (Rust bake-core WASM) end-to-end regression test.
//
// Guards Bake Inspector whenever Rust core (bake-core, bake-css, bake-wasm),
// JS signal format (packages/core/src/signal), or docs/ changes:
//   1. Rebuilds bake-core.wasm + samples and runs strict Node WASM verification
//      (unless --skip-wasm-build is passed).
//   2. Serves the built docs site (`docs/dist/public`, syncing fresh studio wasm/samples)
//      and drives headless Chromium through `/playground` and legacy `/studio`:
//      - zero console/page errors, zero BakedError banners
//      - real Norrow sample loads (108 nodes, photos loaded, tabs visible, banner visible)
//      - root wheel scroll + reset pill works
//      - Dark mode toggle works
//      - iPhone Duo (Folded 466x678) & iPhone Duo (Unfolded 951x669 + hinge) presets work
//      - Product Detail sample loads with required route/query params and live substitution + scroll
//      - iOS SwiftUI Screen loads cleanly
//
// Usage:
//   node tests/e2e/bake-studio/web.ts [--skip-wasm-build]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { checkLanding } from './landing.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const docsDir = join(repo, 'docs');
const publicStudioDir = join(docsDir, 'public', 'studio');
const distPublicDir = join(docsDir, 'dist', 'public');
const distStudioDir = join(distPublicDir, 'studio');
const skipWasmBuild = process.argv.includes('--skip-wasm-build');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.baked': 'application/octet-stream',
};

function startStaticServer(rootDir: string): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer((req, res) => {
      const rawUrl = (req.url ?? '/').split('?')[0] ?? '/';
      const cleanPath = decodeURIComponent(rawUrl).replace(/^\/+/, '');
      const candidates = [
        join(rootDir, cleanPath),
        join(rootDir, cleanPath, 'index.html'),
        join(rootDir, `${cleanPath}.html`),
      ];
      let target: string | null = null;
      for (const c of candidates) {
        const abs = resolve(c);
        if (!abs.startsWith(resolve(rootDir))) continue;
        if (existsSync(abs) && statSync(abs).isFile()) {
          target = abs;
          break;
        }
      }
      if (!target) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ct = MIME[extname(target).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': ct });
      res.end(readFileSync(target));
    });
    server.on('error', rejectServer);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        rejectServer(new Error('Failed to bind static server'));
        return;
      }
      resolveServer({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Bake Inspector E2E assertion failed: ${msg}`);
}

async function main() {
  if (!skipWasmBuild) {
    console.log('▸ building & verifying bake-core.wasm and samples...');
    execFileSync(process.execPath, [join(docsDir, 'scripts', 'build-studio-wasm.ts')], {
      cwd: repo,
      stdio: 'inherit',
    });
  }

  if (!existsSync(join(distPublicDir, 'playground', 'index.html'))) {
    console.log('▸ docs/dist/public/playground missing; building @bake-native/docs...');
    const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    execFileSync(pnpmCmd, ['--filter', '@bake-native/docs', '--fail-if-no-match', 'build'], {
      cwd: repo,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  } else {
    // Always sync the latest Rust WASM & baked samples into the served static output.
    cpSync(publicStudioDir, distStudioDir, { recursive: true, force: true });
  }

  const { url, close } = await startStaticServer(distPublicDir);
  // The headless shell's out-of-process GPU never settles a media element on macOS 27, and a
  // <video preload="auto"> delays `load`, so the landing page's goto would time out.
  const browser = await chromium.launch({ args: ['--in-process-gpu'] });
  try {
    await checkLanding(browser, url);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(`HTTP ${res.status()} ${res.url()}`);
    });

    // 1. Open /playground and wait for WASM boot + default Norrow sample
    await page.goto(`${url}/playground`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="studio-viewport"]', { timeout: 15_000 });
    await page.waitForFunction(
      () => document.body.innerText.includes('WASM ·') && document.body.innerText.includes('Warm layers'),
      undefined,
      { timeout: 15_000 },
    );

    const title = await page.title();
    assert(title.includes('Bake Inspector'), `expected title to include "Bake Inspector", got "${title}"`);
    const licenses = await page.getByRole('link', { name: 'Licenses' }).getAttribute('href');
    const notices = await page.request.get(new URL(licenses ?? '', page.url()).href);
    assert(notices.ok() && (await notices.text()).includes('bake-core.wasm'), 'the Licenses link opens the notices');
    assert(
      !(await page.locator('body').innerText()).includes('BakedError'),
      'BakedError banner must not appear on /playground',
    );

    // 2. Verify Norrow layout, tabs visibility, and real product photos loaded
    const norrowState = await page.evaluate(() => {
      const vp = document.querySelector('[data-testid="studio-viewport"]') as HTMLElement;
      const vpText = vp?.innerText ?? '';
      const imgs = Array.from(vp?.querySelectorAll('img') ?? []);
      const brokenImgs = imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src);
      return {
        w: vp?.style.width,
        h: vp?.style.height,
        hasBanner: vpText.includes('Warm layers'),
        hasTabs: vpText.includes('Shop') && vpText.includes('Browse') && vpText.includes('Orders'),
        imgCount: imgs.length,
        brokenImgs,
      };
    });
    assert(
      norrowState.w === '393px' && norrowState.h === '852px',
      `expected iPhone 16 393x852, got ${norrowState.w}x${norrowState.h}`,
    );
    assert(norrowState.hasBanner, 'Norrow hero banner text missing');
    assert(norrowState.hasTabs, 'Norrow Shop/Browse/Orders tabs missing');
    assert(norrowState.imgCount >= 3, `expected Norrow product photos to render, found ${norrowState.imgCount}`);
    assert(norrowState.brokenImgs.length === 0, `broken Norrow images: ${norrowState.brokenImgs.join(', ')}`);
    console.log(`ok   Norrow default sample loaded (393x852, ${norrowState.imgCount} photos)`);

    // 3. Root wheel scroll + reset pill
    await page.evaluate(() => {
      const vp = document.querySelector('[data-testid="studio-viewport"]')!;
      const r = vp.getBoundingClientRect();
      vp.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: 420,
          deltaMode: 0,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('button')).some((b) => b.textContent?.includes('scroll 420px')),
      undefined,
      { timeout: 5_000 },
    );
    await page.locator('button', { hasText: 'scroll 420px' }).click();
    await page.waitForFunction(
      () => !Array.from(document.querySelectorAll('button')).some((b) => b.textContent?.includes('scroll ')),
      undefined,
      { timeout: 5_000 },
    );
    console.log('ok   Norrow root wheel scroll (420px) and reset pill');

    // 4. Dark mode toggle
    await page.locator('button', { hasText: 'Light' }).click();
    await page.waitForSelector('button:has-text("Dark")', { timeout: 5_000 });
    await page.locator('button', { hasText: 'Dark' }).click();
    console.log('ok   Dark mode toggle re-commit');

    // 5. iPhone Duo (Folded 466x678) & iPhone Duo (Unfolded 951x669) presets
    const presetSelect = page.locator('select').nth(1);
    await presetSelect.selectOption('iphone-duo-folded');
    await page.waitForFunction(
      () => {
        const vp = document.querySelector('[data-testid="studio-viewport"]') as HTMLElement | null;
        return vp?.style.width === '466px' && vp?.style.height === '678px';
      },
      undefined,
      { timeout: 5_000 },
    );
    console.log('ok   iPhone Duo (Folded) preset 466x678');

    await presetSelect.selectOption('iphone-duo-unfolded');
    await page.waitForFunction(
      () => {
        const vp = document.querySelector('[data-testid="studio-viewport"]') as HTMLElement | null;
        return (
          vp?.style.width === '951px' &&
          vp?.style.height === '669px' &&
          document.querySelector('[data-testid="studio-duo-hinge"]') !== null
        );
      },
      undefined,
      { timeout: 5_000 },
    );
    console.log('ok   iPhone Duo (Unfolded) preset 951x669 + center hinge');

    // 6. Product Detail sample -> default Picsum ?image pre-filled + skeleton ?title -> dynamic swap -> reset
    const mockPhoto = readFileSync(join(publicStudioDir, 'samples', 'norrow', 'assets', 'backpack.bc323a36.jpg'));
    await page.route('https://picsum.photos/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/jpeg', body: mockPhoto }),
    );
    const sampleSelect = page.locator('select').nth(0);
    await sampleSelect.selectOption('product-detail');
    await page.waitForFunction(
      () => {
        const vp = document.querySelector('[data-testid="studio-viewport"]');
        const img = vp?.querySelector('img') as HTMLImageElement | null;
        const imgInput = document.querySelector('[data-testid="studio-param-search.image"]') as HTMLInputElement | null;
        return (
          document.querySelector('[data-testid="studio-params-bar"]') !== null &&
          document.querySelector('[data-testid="studio-image-skeleton"]') === null &&
          document.querySelector('[data-testid="studio-text-skeleton"]') !== null &&
          imgInput?.value === 'https://picsum.photos/seed/bake-pack/800/600' &&
          Boolean(
            img && img.src === 'https://picsum.photos/seed/bake-pack/800/600' && img.complete && img.naturalWidth > 0,
          )
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await page.locator('[data-testid="studio-param-preset-Minimal Desk Lamp"]').click();
    await page.waitForFunction(
      () => {
        const vp = document.querySelector('[data-testid="studio-viewport"]');
        const img = vp?.querySelector('img') as HTMLImageElement | null;
        const imgInput = document.querySelector('[data-testid="studio-param-search.image"]') as HTMLInputElement | null;
        return (
          Boolean(vp?.textContent?.includes('Minimal Desk Lamp')) &&
          imgInput?.value === 'https://picsum.photos/seed/bake-lamp/800/600' &&
          Boolean(
            img && img.src === 'https://picsum.photos/seed/bake-lamp/800/600' && img.complete && img.naturalWidth > 0,
          ) &&
          document.querySelector('[data-testid="studio-image-skeleton"]') === null &&
          document.querySelector('[data-testid="studio-text-skeleton"]') === null
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await page
      .locator('[data-testid="studio-param-search.image"]')
      .fill('https://picsum.photos/seed/bake-custom/800/600');
    await page.waitForFunction(
      () => {
        const vp = document.querySelector('[data-testid="studio-viewport"]');
        const img = vp?.querySelector('img') as HTMLImageElement | null;
        return Boolean(
          img && img.src === 'https://picsum.photos/seed/bake-custom/800/600' && img.complete && img.naturalWidth > 0,
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await page.locator('[data-testid="studio-params-bar"] button', { hasText: 'Reset' }).click();
    await page.waitForFunction(
      () => {
        const vp = document.querySelector('[data-testid="studio-viewport"]');
        const img = vp?.querySelector('img') as HTMLImageElement | null;
        const imgInput = document.querySelector('[data-testid="studio-param-search.image"]') as HTMLInputElement | null;
        return (
          document.querySelector('[data-testid="studio-image-skeleton"]') === null &&
          document.querySelector('[data-testid="studio-text-skeleton"]') !== null &&
          imgInput?.value === 'https://picsum.photos/seed/bake-pack/800/600' &&
          Boolean(img && img.src === 'https://picsum.photos/seed/bake-pack/800/600')
        );
      },
      undefined,
      { timeout: 5_000 },
    );
    console.log('ok   Product Detail default Picsum ?image + skeleton ?title -> live swap -> reset');

    // 7. iOS SwiftUI Screen sample
    await sampleSelect.selectOption('ios-swiftui');
    await page.waitForFunction(
      () => document.body.innerText.includes('2 nodes') && document.body.innerText.includes('Native SwiftUI'),
      undefined,
      { timeout: 10_000 },
    );
    await page.locator('button', { hasText: 'Sheet: Preferences' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('Zero-JS First Frame'), undefined, {
      timeout: 5_000,
    });
    console.log('ok   iOS SwiftUI Screen sample and Preferences sheet loaded');

    // 8. Legacy /studio alias still resolves cleanly
    const studioRes = await page.goto(`${url}/studio`, { waitUntil: 'networkidle' });
    assert(studioRes?.status() === 200, `expected /studio HTTP 200, got ${studioRes?.status()}`);
    await page.waitForSelector('[data-testid="studio-viewport"]', { timeout: 15_000 });
    console.log('ok   Legacy /studio alias route works');

    assert(errors.length === 0, `unexpected browser errors:\n  - ${errors.join('\n  - ')}`);
    console.log('✓ All Bake Inspector E2E checks passed.');
  } finally {
    await browser.close();
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
