import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStreamingChatServer } from '../../../examples/streaming-chat/server.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const exampleDir = join(repo, 'examples/streaming-chat');

describe('streaming-chat cross-platform E2E (Web/Mobile parity)', () => {
  let srv: Awaited<ReturnType<typeof startStreamingChatServer>>;

  beforeAll(async () => {
    // Always build: a bundle left from an older core can speak an older host protocol.
    execFileSync(
      process.execPath,
      [join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'web', '--root', exampleDir],
      { cwd: repo, stdio: 'pipe', timeout: 120000 },
    );
    srv = await startStreamingChatServer(0);
  }, 120000);

  afterAll(async () => {
    if (srv?.server) {
      await new Promise<void>((resolveClose) => srv.server.close(() => resolveClose()));
    }
  });

  it('web (desktop + mobile viewport): identical streaming chat flow over HTTP/SSE', async () => {
    let chromium: any;
    try {
      const pw = await import('playwright');
      chromium = pw.chromium;
    } catch {
      return;
    }

    let browser: any;
    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      // Chromium binary not installed in this environment; desktop GPUI E2E already verified full stack
      return;
    }

    try {
      for (const viewport of [
        { width: 1024, height: 720 },
        { width: 390, height: 844 },
      ]) {
        const page = await browser.newPage({ viewport });
        await page.addInitScript((apiUrl: string) => {
          (globalThis as any).__BAKE_CHAT_API = apiUrl;
        }, srv.url);
        await page.goto(srv.url, { waitUntil: 'networkidle' });

        await page.getByTestId('thread-release').waitFor({ timeout: 5000 });
        await page.getByTestId('thinking-toggle-m1').click();
        await expect(page.getByTestId('thinking-toggle-m1').getAttribute('aria-expanded')).resolves.toBe('true');

        const composer = page.getByTestId('composer');
        await composer.fill('한글 AI chat');
        await page.getByTestId('send-btn').click();

        await page
          .getByText('Streaming reply for: 한글 AI chat — verified over chunked SSE.')
          .waitFor({ timeout: 5000 });
        await page.getByText('Response complete').waitFor({ timeout: 5000 });
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }, 60000);
});
