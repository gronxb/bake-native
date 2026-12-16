// node --test tests/e2e/element-api    (pnpm --filter @bake-native/e2e-tests element-api)
//
// examples/element-api on the web (the E2E suite checks the same on every host:
// scenarios/element-api, scenarios/catalog and platform/element-api):
// - the Dialog moves focus to its first button, keeps Tab inside (the page behind is inert, Tab
//   loops at the ends), returns focus to the trigger on close and unmounts after its exit animation;
// - @floating-ui/core popovers: below the anchor where they fit, flipped above at the bottom
//   edge, shifted inside the screen at the right edge, positioned before their first frame.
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
const app = join(repo, 'examples/element-api');
const VIEW = { width: 390, height: 844 };
let out, server, origin, browser;

before(async () => {
  out = mkdtempSync(join(tmpdir(), 'bake-element-api-web-'));
  const r = spawnSync(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', app, '--target', 'web', '--out', out],
    { cwd: repo, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `bake build --target web:\n${r.stdout}\n${r.stderr}`);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const body = readFileSync(join(out, 'web', path === '/' ? 'index.html' : path));
      res.writeHead(200, { 'content-type': types[extname(path) || '.html'] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
  if (out) rmSync(out, { recursive: true, force: true });
});

async function page() {
  const p = await browser.newPage({ viewport: VIEW });
  await p.goto(origin);
  await p.getByTestId('open-dialog').waitFor();
  return p;
}
const focused = (p) => p.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);

test('the dialog moves focus in, keeps it in, returns it and unmounts after its exit animation', async () => {
  const p = await page();
  await p.getByTestId('open-dialog').click();
  await p.getByTestId('dialog').waitFor();
  assert.equal(await focused(p), 'dialog-first');
  await p.keyboard.press('Tab');
  assert.equal(await focused(p), 'dialog-middle');
  await p.keyboard.press('Tab');
  assert.equal(await focused(p), 'dialog-last');
  await p.keyboard.press('Tab');
  assert.equal(await focused(p), 'dialog-first', 'Tab loops inside');
  await p.keyboard.press('Shift+Tab');
  assert.equal(await focused(p), 'dialog-last', 'Shift+Tab loops back');
  assert.equal(await p.evaluate(() => document.querySelector('.page').inert), true);
  await p.getByTestId('dialog-last').click();
  assert.equal(await focused(p), 'open-dialog', 'focus returns to the trigger');
  // Still mounted while the exit animation runs, then gone.
  assert.equal(await p.getByTestId('dialog').count(), 1);
  await p.getByTestId('dialog').waitFor({ state: 'detached', timeout: 2000 });
  assert.match(await p.getByTestId('log').textContent(), /^dialog unmounted after exit, focus: open-dialog$/);
  await p.close();
});

test('popovers flip above at the bottom edge and shift inside at the right edge', async () => {
  const p = await page();
  const box = async (id) => p.getByTestId(id).boundingBox();
  const cases = [
    ['tl', 'bottom-start'],
    ['tr', 'bottom-start'],
    ['bl', 'top-start'],
    ['br', 'top-start'],
  ];
  for (const [id, placement] of cases) {
    await p.getByTestId(`anchor-${id}`).click();
    await p.getByTestId('popover').waitFor();
    await p.waitForFunction(() => document.querySelector('[data-testid=popover]').classList.contains('placed'));
    const a = await box(`anchor-${id}`);
    const m = await box('popover');
    assert.match(await p.getByTestId('log').textContent(), new RegExp(`^${id}: ${placement} at `));
    assert.ok(m.x >= 8 - 0.5 && m.x + m.width <= VIEW.width - 8 + 0.5, `${id}: inside the screen ${JSON.stringify(m)}`);
    // Shifted: the right anchors' popovers end 8px inside the screen (bottom-start would overflow).
    if (id.endsWith('r')) assert.ok(Math.abs(m.x + m.width - (VIEW.width - 8)) < 1, `${id}: shifted to the edge`);
    else assert.ok(Math.abs(m.x - a.x) < 1, `${id}: aligned with the anchor's start`);
    if (placement.startsWith('bottom'))
      assert.ok(Math.abs(m.y - (a.y + a.height + 6)) < 1, `${id}: 6px below the anchor`);
    else assert.ok(Math.abs(m.y + m.height - (a.y - 6)) < 1, `${id}: 6px above the anchor`);
    await p.getByTestId('popover-close').click();
  }
  await p.close();
});
