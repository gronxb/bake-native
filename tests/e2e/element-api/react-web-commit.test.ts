import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');

async function withPage(app, run) {
  const out = await mkdtemp(join(tmpdir(), 'bake-react-web-commit-'));
  let server, browser;
  try {
    const result = spawnSync(
      process.execPath,
      [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', app, '--target', 'web', '--out', out],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const web = join(out, 'web');
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
    server = createServer(async (req, res) => {
      const path = new URL(req.url, 'http://localhost').pathname;
      const file = resolve(web, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(web + sep)) return res.writeHead(404).end();
      try {
        const content = await readFile(file);
        res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' }).end(content);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await run(page);
  } finally {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(out, { recursive: true, force: true });
  }
}

test('the web React layout effect sees the changed DOM and sibling layout on the same commit', async () => {
  await withPage(join(here, 'react-commit-fixture'), async (page) => {
    const observed = page.getByTestId('layout-effect');
    await observed.and(page.locator('[data-observed="40,40,40,40"]')).waitFor();
    await page.getByRole('button', { name: 'Resize' }).click();
    await observed.and(page.locator('[data-observed="104,104,104,104"]')).waitFor();
  });
});

test('React reports modal focus on entry and on return to the opener after removal', async () => {
  await withPage(join(repo, 'examples/element-api/react'), async (page) => {
    await page.getByTestId('open-dialog').click();
    const active = () => page.evaluate(() => document.activeElement?.id);
    assert.equal(await active(), 'dialog-first');
    assert.equal(await page.getByTestId('dialog-status').textContent(), 'dialog open, focus: dialog-first');
    await page.getByTestId('dialog-first').click();
    await page.getByTestId('dialog').waitFor({ state: 'detached' });
    assert.equal(await active(), 'open-dialog');
    assert.equal(await page.getByTestId('log').textContent(), 'dialog unmounted after exit, focus: open-dialog');
  });
});
