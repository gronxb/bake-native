import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, test } from 'vitest';

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const { chromium } = createRequire(resolve(repoRoot, 'tests/e2e/package.json'))('playwright');
const bakeBin = join(repoRoot, 'packages/cli/dist/bake.js');

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const APP_CSS = `
.block-wrap { display: block; }
.b { display: inline-block; width: 150px; height: 56px; padding: 4px 10px; border: 1px solid #1d1d1f; }
.left { text-align: left; }
.narrow { width: 90px; height: 72px; }
.ok-flex { display: flex; align-items: center; justify-content: center; height: 48px; }
.ok-inline-flex { display: inline-flex; align-items: center; justify-content: center; height: 48px; }
.ok-grid { display: grid; place-items: center; height: 48px; }
.ok-inline-grid { display: inline-grid; place-items: center; height: 48px; }
.ok-none { display: none; }
.ok-contents { display: contents; }
.now-block { display: block; height: 48px; }
`;

const APP_TSRX = `import { useState } from 'octane';
import './styles.css';

export function App() @{
  const [makeBlock, setMakeBlock] = useState(false);
  <view testID="root">
    <view class="block-wrap">
      <pressable class="b">Block</pressable>
      <pressable class="b">Block duplicate</pressable>
      <pressable class="b left">Left</pressable>
      <pressable class="b narrow">Two line label</pressable>
    </view>
    <pressable class="ok-flex">Flex</pressable>
    <pressable class="ok-inline-flex">InlineFlex</pressable>
    <pressable class="ok-grid">Grid</pressable>
    <pressable class="ok-inline-grid">InlineGrid</pressable>
    <pressable class="ok-none">None</pressable>
    <pressable class="ok-contents">Contents</pressable>
    <pressable
      testID="toggle"
      class={makeBlock ? 'ok-flex now-block' : 'ok-flex'}
      onPress={() => setMakeBlock(true)}
    >
      Toggle
    </pressable>
  </view>
}
`;

async function runWebBuild(dev: boolean) {
  const root = mkdtempSync(join(tmpdir(), `bake-octane-pressable-display-${dev ? 'dev' : 'prod'}-`));
  let server: ReturnType<typeof createServer> | undefined;
  try {
    symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'octane-pressable-display-test', type: 'module' }),
    );
    writeFileSync(join(root, 'src/styles.css'), APP_CSS);
    writeFileSync(join(root, 'src/App.tsrx'), APP_TSRX);
    const out = join(root, 'dist');
    execFileSync(process.execPath, [bakeBin, 'build', '--root', root, '--target', 'web', '--out', out], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, BAKE_DEV_CHECKS: dev ? '1' : '0' },
    });
    const web = join(out, 'web');
    const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
    server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const file = resolve(web, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(web + sep)) return res.writeHead(404).end();
      try {
        res
          .writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' })
          .end(readFileSync(file));
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const page = await browser.newPage();
    const warnings: string[] = [];
    page.on('console', (msg: any) => {
      if (msg.type() === 'warning') warnings.push(msg.text());
    });
    await page.addInitScript(() => {
      const orig = window.getComputedStyle.bind(window);
      (window as any).__buttonComputedStyleCalls = 0;
      window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
        if (el?.tagName === 'BUTTON') (window as any).__buttonComputedStyleCalls++;
        return orig(el, pseudo);
      }) as typeof window.getComputedStyle;
    });
    const addr = server.address() as { port: number };
    await page.goto(`http://127.0.0.1:${addr.port}/`);
    await page.getByTestId('toggle').waitFor();
    await page.waitForTimeout(50);
    const initialWarnings = [...warnings];
    await page.getByTestId('toggle').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="toggle"]')?.className.includes('now-block'));
    await page.waitForTimeout(50);
    const buttonComputedStyleCalls = await page.evaluate(() => (window as any).__buttonComputedStyleCalls);
    await page.close();
    return { initialWarnings, allWarnings: warnings, buttonComputedStyleCalls };
  } finally {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  }
}

test('Octane web Pressable warns once per class in dev mode and re-checks on class change', async () => {
  const { initialWarnings, allWarnings } = await runWebBuild(true);
  assert.equal(initialWarnings.length, 3, initialWarnings.join('\n'));
  assert.match(
    initialWarnings[0],
    /display: "inline-block".*display: flex \(or inline-flex\).*alignItems.*justifyContent.*\(class: "b"\)/,
  );
  assert.match(initialWarnings[1], /display: "inline-block".*\(class: "b left"\)/);
  assert.match(initialWarnings[2], /display: "inline-block".*\(class: "b narrow"\)/);
  assert.equal(allWarnings.length, 4, allWarnings.join('\n'));
  assert.match(allWarnings[3], /display: "block".*\(class: "ok-flex now-block"\)/);
});

test('Octane web Pressable does not call getComputedStyle or warn in production builds', async () => {
  const { allWarnings, buttonComputedStyleCalls } = await runWebBuild(false);
  assert.deepEqual(allWarnings, []);
  assert.equal(buttonComputedStyleCalls, 0);
});
