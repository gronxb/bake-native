// Chromium reproduction & regression test for embedded (brownfield) web containers:
//   1. <List> without a fixed height inside a 400x600 scrolling parent element (React & Octane)
//   2. <ScreenStack> inside a 400x600 container on a larger 1280x900 page (React & Octane)
//   3. Full-page web apps keep window scrolling (<List>) and full-viewport height (<ScreenStack>)
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run web-brownfield/web.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const bakeBin = join(repo, 'packages/cli/dist/bake.js');
const VIEWPORT = { width: 1280, height: 900 };

const REACT_APP_SRC = `
import { useState } from 'react';
import { List, Pressable, Text, View } from '@bake-native/react';
import { ScreenStack } from '@bake-native/react/screens';

const ROWS = Array.from({ length: 200 }, (_, i) => ({ id: 'row-' + i, label: 'Row ' + i }));

function ListDemo() {
  return (
    <View>
      <View data-testid="list-header" style={{ height: 100 }}>
        <Text>Header</Text>
      </View>
      <List
        data={ROWS}
        itemHeight={40}
        initialCount={16}
        overscan={1}
        renderItem={({ item }) => (
          <View data-testid={item.id} style={{ height: 40 }}>
            <Text>{item.label}</Text>
          </View>
        )}
      />
    </View>
  );
}

function StackDemo({ withTabSpace }: { withTabSpace: boolean }) {
  const [screens, setScreens] = useState([{ key: 'home' }]);
  const [tab, setTab] = useState<'a' | 'b'>('a');
  return (
    <>
      <ScreenStack
        stackId="main"
        active={tab === 'a'}
        screens={screens}
        onDismiss={(key) => setScreens((s) => s.filter((x) => x.key !== key))}
        renderScreen={(screen) => (
          <View data-testid={'screen-' + screen.key} style={{ padding: 12 }}>
            <Text>{'Screen ' + screen.key}</Text>
            {screen.key === 'home' ? (
              <Pressable data-testid="push-detail" onPress={() => setScreens([{ key: 'home' }, { key: 'detail' }])}>
                <Text>Open Detail</Text>
              </Pressable>
            ) : (
              <Pressable data-testid="pop-detail" onPress={() => setScreens([{ key: 'home' }])}>
                <Text>Back</Text>
              </Pressable>
            )}
            <List
              data={ROWS}
              itemHeight={40}
              initialCount={16}
              overscan={1}
              renderItem={({ item }) => (
                <View data-testid={'stack-' + item.id} style={{ height: 40 }}>
                  <Text>{'Stack ' + item.label}</Text>
                </View>
              )}
            />
          </View>
        )}
      />
      {withTabSpace ? (
        <>
          <ScreenStack
            stackId="other"
            active={tab === 'b'}
            screens={[{ key: 'second-tab' }]}
            onDismiss={() => {}}
            renderScreen={() => (
              <View data-testid="screen-second-tab">
                <Text>Second Tab</Text>
              </View>
            )}
          />
          <View className="bake-ui-tabbar-space" style={{ height: 57 }} />
          <Pressable data-testid="switch-tab-b" onPress={() => setTab('b')}>
            <Text>Tab B</Text>
          </Pressable>
        </>
      ) : null}
    </>
  );
}

export function App() {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') || 'list';
  if (mode === 'stack') return <StackDemo withTabSpace={params.get('tabs') === '1'} />;
  return <ListDemo />;
}
`;

const OCTANE_APP_SRC = `
import { useState } from 'octane';
import { List, Pressable, Text, View } from '@bake-native/octane';
import { ScreenStack } from '@bake-native/octane/screens';

const ROWS = Array.from({ length: 200 }, (_, i) => ({ id: 'row-' + i, label: 'Row ' + i }));

function ListDemo() @{
  <View>
    <View data-testid="list-header" style={{ height: 100 }}>
      <Text>Header</Text>
    </View>
    <List
      data={ROWS}
      itemHeight={40}
      initialCount={16}
      overscan={1}
      renderItem={({ item }) => (
        <View data-testid={item.id} style={{ height: 40 }}>
          <Text>{item.label}</Text>
        </View>
      )}
    />
  </View>
}

function StackScreen({ screen, onPush, onPop }) @{
  <View data-testid={'screen-' + screen.key} style={{ padding: 12 }}>
    <Text>{'Screen ' + screen.key}</Text>
    @if (screen.key === 'home') {
      <Pressable data-testid="push-detail" onPress={onPush}>
        <Text>Open Detail</Text>
      </Pressable>
    } @else {
      <Pressable data-testid="pop-detail" onPress={onPop}>
        <Text>Back</Text>
      </Pressable>
    }
    <List
      data={ROWS}
      itemHeight={40}
      initialCount={16}
      overscan={1}
      renderItem={({ item }) => (
        <View data-testid={'stack-' + item.id} style={{ height: 40 }}>
          <Text>{'Stack ' + item.label}</Text>
        </View>
      )}
    />
  </View>
}

function StackDemo({ withTabSpace }) @{
  const [screens, setScreens] = useState([{ key: 'home' }]);
  const [tab, setTab] = useState('a');
  const push = () => setScreens([{ key: 'home' }, { key: 'detail' }]);
  const pop = () => setScreens([{ key: 'home' }]);
  <>
    <ScreenStack
      stackId="main"
      active={tab === 'a'}
      screens={screens}
      onDismiss={(key) => setScreens((s) => s.filter((x) => x.key !== key))}
      renderScreen={(screen) => <StackScreen screen={screen} onPush={push} onPop={pop} />}
    />
    @if (withTabSpace) {
      <>
        <ScreenStack
          stackId="other"
          active={tab === 'b'}
          screens={[{ key: 'second-tab' }]}
          onDismiss={() => {}}
          renderScreen={() => (
            <View data-testid="screen-second-tab">
              <Text>Second Tab</Text>
            </View>
          )}
        />
        <View class="bake-ui-tabbar-space" style={{ height: 57 }} />
        <Pressable data-testid="switch-tab-b" onPress={() => setTab('b')}>
          <Text>Tab B</Text>
        </Pressable>
      </>
    }
  </>
}

export function App() @{
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') || 'list';
  @if (mode === 'stack') {
    <StackDemo withTabSpace={params.get('tabs') === '1'} />
  } @else {
    <ListDemo />
  }
}
`;

function buildWebFixture(baseDir: string, renderer: 'react' | 'octane') {
  const appDir = join(baseDir, renderer);
  const outDir = join(baseDir, `out-${renderer}`);
  mkdirSync(join(appDir, 'src'), { recursive: true });
  writeFileSync(
    join(appDir, 'package.json'),
    JSON.stringify(
      {
        name: `web-brownfield-${renderer}`,
        private: true,
        type: 'module',
        dependencies:
          renderer === 'react'
            ? { '@bake-native/react': 'workspace:*', '@bake-native/screens': 'workspace:*' }
            : { '@bake-native/octane': 'workspace:*', '@bake-native/screens': 'workspace:*' },
      },
      null,
      2,
    ),
  );
  if (renderer === 'react') {
    writeFileSync(join(appDir, 'src/App.tsx'), REACT_APP_SRC);
  } else {
    writeFileSync(join(appDir, 'src/App.tsrx'), OCTANE_APP_SRC);
  }
  const result = spawnSync(process.execPath, [bakeBin, 'build', '--root', appDir, '--target', 'web', '--out', outDir], {
    cwd: repo,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `bake build (${renderer}):\n${result.stdout}\n${result.stderr}`);
  return join(outDir, 'web');
}

function extractEntryTags(webDir: string): string {
  const html = readFileSync(join(webDir, 'index.html'), 'utf8');
  const tags: string[] = [];
  for (const m of html.matchAll(/<link[^>]+rel="stylesheet"[^>]*>|<script[^>]+type="module"[^>]*><\/script>/g)) {
    tags.push(m[0]);
  }
  assert.ok(tags.length > 0, `no entry tags found in ${webDir}/index.html:\n${html}`);
  return tags.join('\n');
}

function renderHostHtml(renderer: 'react' | 'octane', layout: 'direct' | 'nested', entryTags: string) {
  // Rewrite relative asset paths `./assets/...` to `/${renderer}/assets/...`
  const rewritten = entryTags
    .replaceAll('./assets/', `/${renderer}/assets/`)
    .replaceAll('"/assets/', `"/${renderer}/assets/`);
  const mount =
    layout === 'direct'
      ? `<div id="root" data-testid="host-box" style="width: 400px; height: 600px; overflow-y: auto; border: 2px solid #94a3b8; box-sizing: border-box;"></div>`
      : `<div id="host-box" data-testid="host-box" style="width: 400px; height: 600px; overflow-y: auto; border: 2px solid #94a3b8; box-sizing: border-box;"><div id="root"></div></div>`;
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      body { margin: 0; font-family: system-ui, sans-serif; }
      .outer-page { min-height: 2400px; padding: 80px 40px; background: #f8fafc; }
    </style>
    ${rewritten}
  </head>
  <body>
    <div class="outer-page">
      <div style="height: 120px;">Outer page banner</div>
      ${mount}
      <div style="height: 1200px;">Outer page footer</div>
    </div>
  </body>
</html>`;
}

let tempDir: string;
let server: Server;
let origin: string;
let browser: Browser;
const webDirs: Record<'react' | 'octane', string> = { react: '', octane: '' };
const entryTags: Record<'react' | 'octane', string> = { react: '', octane: '' };

beforeAll(async () => {
  const outRoot = join(here, '..', '.out');
  mkdirSync(outRoot, { recursive: true });
  tempDir = mkdtempSync(join(outRoot, 'web-brownfield-'));
  webDirs.react = buildWebFixture(tempDir, 'react');
  webDirs.octane = buildWebFixture(tempDir, 'octane');
  entryTags.react = extractEntryTags(webDirs.react);
  entryTags.octane = extractEntryTags(webDirs.octane);

  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
  };
  server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const match = /^\/(react|octane)\/(embed-direct|embed-nested|full)(\/.*)?$/.exec(path);
    if (match) {
      const renderer = match[1] as 'react' | 'octane';
      const kind = match[2];
      if (kind === 'full') {
        const html = readFileSync(join(webDirs[renderer], 'index.html'), 'utf8')
          .replaceAll('./assets/', `/${renderer}/assets/`)
          .replaceAll('"/assets/', `"/${renderer}/assets/`);
        res.writeHead(200, { 'content-type': mime['.html'] }).end(html);
        return;
      }
      const html = renderHostHtml(renderer, kind === 'embed-direct' ? 'direct' : 'nested', entryTags[renderer]);
      res.writeHead(200, { 'content-type': mime['.html'] }).end(html);
      return;
    }
    const assetMatch = /^\/(react|octane)\/(.+)$/.exec(path);
    if (assetMatch) {
      const renderer = assetMatch[1] as 'react' | 'octane';
      const file = join(webDirs[renderer], assetMatch[2]);
      try {
        const body = readFileSync(file);
        res.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' }).end(body);
        return;
      } catch {
        res.writeHead(404).end();
        return;
      }
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  origin = `http://127.0.0.1:${addr.port}`;
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

async function openPage(urlPath: string): Promise<Page> {
  const page = await browser.newPage({ viewport: VIEWPORT });
  page.on('pageerror', (err) => {
    throw err;
  });
  await page.goto(origin + urlPath, { waitUntil: 'networkidle' });
  return page;
}

describe.each(['react', 'octane'] as const)('%s web brownfield container', (renderer) => {
  test.each(['embed-direct', 'embed-nested'] as const)(
    'Bug 1 (%s): <List> without fixed height renders new rows as its 400x600 scrolling parent scrolls',
    async (layout) => {
      const page = await openPage(`/${renderer}/${layout}?mode=list`);
      try {
        await page.getByTestId('row-0').waitFor();
        // Scroll the outer page first and wait for it to settle so container coordinates are tested under outer scroll.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              window.scrollTo(0, 150);
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            }),
        );

        // Scroll the 400x600 parent container down to row 100 (header 100px + 100*40px = 4100px).
        await page.evaluate(() => {
          const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          box.scrollTop = 4100;
        });
        await page.getByTestId('row-100').waitFor({ timeout: 2000 });
        assert.equal((await page.getByTestId('row-100').textContent())?.trim(), 'Row 100');

        // Scroll near the end of the 200-row list.
        await page.evaluate(() => {
          const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          box.scrollTop = 7500;
        });
        await page.getByTestId('row-190').waitFor({ timeout: 2000 });
        assert.equal((await page.getByTestId('row-190').textContent())?.trim(), 'Row 190');

        // Scroll back to the top.
        await page.evaluate(() => {
          const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          box.scrollTop = 0;
        });
        await page.getByTestId('row-0').waitFor({ timeout: 2000 });
      } finally {
        await page.close();
      }
    },
  );

  test.each(['embed-direct', 'embed-nested'] as const)(
    'Bug 2 (%s): ScreenStack fits cleanly inside a 400x600 container instead of overflowing to 100vh (900px)',
    async (layout) => {
      const page = await openPage(`/${renderer}/${layout}?mode=stack`);
      try {
        await page.getByTestId('screen-home').waitFor();
        const metrics = await page.evaluate(() => {
          const host = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          const stack = document.getElementById('bn-tab-main') as HTMLElement;
          const screen = document.getElementById('bn-root-main') as HTMLElement;
          return {
            viewportHeight: window.innerHeight,
            hostClientHeight: host.clientHeight,
            hostScrollHeight: host.scrollHeight,
            stackHeight: stack.getBoundingClientRect().height,
            screenHeight: screen.getBoundingClientRect().height,
          };
        });
        assert.equal(metrics.viewportHeight, 900);
        // Host box has 600px border-box with 2px top+bottom border -> 596px clientHeight.
        assert.equal(metrics.hostClientHeight, 596);
        assert.ok(
          Math.abs(metrics.stackHeight - metrics.hostClientHeight) <= 1,
          `expected ScreenStack height (${metrics.stackHeight}) to match host clientHeight (${metrics.hostClientHeight}), not viewport (${metrics.viewportHeight})`,
        );
        assert.ok(
          metrics.hostScrollHeight <= metrics.hostClientHeight + 1,
          `ScreenStack overflowed host box: scrollHeight=${metrics.hostScrollHeight} > clientHeight=${metrics.hostClientHeight}`,
        );
        assert.ok(
          Math.abs(metrics.screenHeight - metrics.hostClientHeight) <= 1,
          `active screen slot height (${metrics.screenHeight}) should match host clientHeight (${metrics.hostClientHeight})`,
        );

        // A <List> without fixed height inside the ScreenStack's scrolling screen slot also updates on scroll.
        await page.evaluate(() => {
          const screen = document.getElementById('bn-root-main') as HTMLElement;
          screen.scrollTop = 4100;
        });
        await page.getByTestId('stack-row-100').waitFor({ timeout: 2000 });

        // Push & pop screen keeps container height.
        await page.evaluate(() => {
          const screen = document.getElementById('bn-root-main') as HTMLElement;
          screen.scrollTop = 0;
        });
        await page.getByTestId('push-detail').click();
        await page.getByTestId('screen-detail').waitFor();
        const pushedHeight = await page.evaluate(
          () => (document.getElementById('bn-tab-main') as HTMLElement).getBoundingClientRect().height,
        );
        assert.ok(Math.abs(pushedHeight - metrics.hostClientHeight) <= 1);

        // Resizing the host container updates ScreenStack height so it never overflows.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              const host = document.querySelector('[data-testid="host-box"]') as HTMLElement;
              host.style.height = '420px';
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            }),
        );
        const resized = await page.evaluate(() => {
          const host = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          const stack = document.getElementById('bn-tab-main') as HTMLElement;
          return { hostClientHeight: host.clientHeight, stackHeight: stack.getBoundingClientRect().height };
        });
        assert.equal(resized.hostClientHeight, 416);
        assert.ok(
          Math.abs(resized.stackHeight - resized.hostClientHeight) <= 1,
          `expected resized ScreenStack (${resized.stackHeight}) to match host (${resized.hostClientHeight})`,
        );
      } finally {
        await page.close();
      }
    },
  );

  test('Full-page app keeps window scrolling for <List> and full-viewport height for ScreenStack (including tabs)', async () => {
    const listPage = await openPage(`/${renderer}/full?mode=list`);
    try {
      await listPage.getByTestId('row-0').waitFor();
      await listPage.evaluate(() => window.scrollTo(0, 4100));
      await listPage.getByTestId('row-100').waitFor({ timeout: 2000 });
      assert.equal((await listPage.getByTestId('row-100').textContent())?.trim(), 'Row 100');
    } finally {
      await listPage.close();
    }

    const stackPage = await openPage(`/${renderer}/full?mode=stack&tabs=1`);
    try {
      await stackPage.getByTestId('screen-home').waitFor();
      const firstTabHeight = await stackPage.evaluate(
        () => (document.getElementById('bn-tab-main') as HTMLElement).getBoundingClientRect().height,
      );
      assert.equal(firstTabHeight, VIEWPORT.height, 'full-page ScreenStack keeps 100vh even with tabbar-space sibling');

      // Switch to initially-hidden second tab: must also size to 100vh when activated.
      await stackPage.getByTestId('switch-tab-b').click();
      await stackPage.getByTestId('screen-second-tab').waitFor();
      const secondTabHeight = await stackPage.evaluate(
        () => (document.getElementById('bn-tab-other') as HTMLElement).getBoundingClientRect().height,
      );
      assert.equal(secondTabHeight, VIEWPORT.height, 'activated hidden tab keeps 100vh on full-page app');
    } finally {
      await stackPage.close();
    }
  });
});
