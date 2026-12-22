// Chromium reproduction & regression test for embedded (brownfield) web containers:
//   1. <List> without a fixed height inside a 400x600 scrolling parent element (React & Octane),
//      including empty->500 rows dynamic re-resolution and overflow-x: auto wrappers on window scroll
//   2. <ScreenStack> inside a 400x600 container on a larger 1280x900 page (React & Octane)
//   3. Full-page web apps keep window scrolling (<List>) and full-viewport height (<ScreenStack>)
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run web-brownfield/web.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const ROWS_200 = Array.from({ length: 200 }, (_, i) => ({ id: 'row-' + i, label: 'Row ' + i }));
const ROWS_500 = Array.from({ length: 500 }, (_, i) => ({ id: 'row-' + i, label: 'Row ' + i }));

function ListDemo({ startEmpty }: { startEmpty: boolean }) {
  const [rows, setRows] = useState(startEmpty ? [] : ROWS_200);
  return (
    <View>
      <View data-testid="list-header" style={{ height: 100 }}>
        <Text>Header</Text>
        {startEmpty ? (
          <Pressable data-testid="populate-500" onPress={() => setRows(ROWS_500)}>
            <Text>Populate 500</Text>
          </Pressable>
        ) : null}
      </View>
      <List
        data={rows}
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
              data={ROWS_200}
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
  return <ListDemo startEmpty={params.get('empty') === '1'} />;
}
`;

const OCTANE_APP_SRC = `
import { useState } from 'octane';
import { List, Pressable, Text, View } from '@bake-native/octane';
import { ScreenStack } from '@bake-native/octane/screens';

const ROWS_200 = Array.from({ length: 200 }, (_, i) => ({ id: 'row-' + i, label: 'Row ' + i }));
const ROWS_500 = Array.from({ length: 500 }, (_, i) => ({ id: 'row-' + i, label: 'Row ' + i }));

function ListDemo({ startEmpty }) @{
  const [rows, setRows] = useState(startEmpty ? [] : ROWS_200);
  <View>
    <View data-testid="list-header" style={{ height: 100 }}>
      <Text>Header</Text>
      @if (startEmpty) {
        <Pressable data-testid="populate-500" onPress={() => setRows(ROWS_500)}>
          <Text>Populate 500</Text>
        </Pressable>
      }
    </View>
    <List
      data={rows}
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
      data={ROWS_200}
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
    <ListDemo startEmpty={params.get('empty') === '1'} />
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

function renderHostHtml(
  renderer: 'react' | 'octane',
  layout: 'direct' | 'nested' | 'overflow-x-only',
  entryTags: string,
) {
  const rewritten = entryTags
    .replaceAll('./assets/', `/${renderer}/assets/`)
    .replaceAll('"/assets/', `"/${renderer}/assets/`);
  let mount: string;
  if (layout === 'direct') {
    mount = `<div id="root" data-testid="host-box" style="width: 400px; height: 600px; overflow-y: auto; border: 2px solid #94a3b8; box-sizing: border-box;"></div>`;
  } else if (layout === 'nested') {
    // Standard CSS: intermediate wrapper carries height: 100% so ScreenStack resolves against the host box.
    mount = `<div id="host-box" data-testid="host-box" style="width: 400px; height: 600px; overflow-y: auto; border: 2px solid #94a3b8; box-sizing: border-box;"><div id="root" style="height: 100%;"></div></div>`;
  } else {
    // Only overflow-x: auto (CSS computes overflow-y: auto too), no vertical height constraint; window scrolls.
    mount = `<div id="h-scroll" data-testid="h-scroll" style="width: 400px; overflow-x: auto; border: 1px solid #cbd5e1;"><div id="root" style="width: 720px;"></div></div>`;
  }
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
    const match = /^\/(react|octane)\/(embed-direct|embed-nested|overflow-x-only|full)(\/.*)?$/.exec(path);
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
      const layout = kind === 'embed-direct' ? 'direct' : kind === 'embed-nested' ? 'nested' : 'overflow-x-only';
      const html = renderHostHtml(renderer, layout, entryTags[renderer]);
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
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              window.scrollTo(0, 150);
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            }),
        );

        await page.evaluate(() => {
          const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          box.scrollTop = 4100;
        });
        await page.getByTestId('row-100').waitFor({ timeout: 2000 });
        assert.equal((await page.getByTestId('row-100').textContent())?.trim(), 'Row 100');

        await page.evaluate(() => {
          const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
          box.scrollTop = 7500;
        });
        await page.getByTestId('row-190').waitFor({ timeout: 2000 });
        assert.equal((await page.getByTestId('row-190').textContent())?.trim(), 'Row 190');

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

  test('Bug 1 (empty->500 rows): <List> mounting empty in a scroll area inside a scrolling page rebinds once 500 rows arrive', async () => {
    const page = await openPage(`/${renderer}/embed-direct?mode=list&empty=1`);
    try {
      await page.getByTestId('populate-500').waitFor();
      // Outer page already scrolls while the inner 400x600 scroll area does not yet overflow.
      const before = await page.evaluate(() => {
        const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
        return {
          pageScrolls: document.documentElement.scrollHeight > window.innerHeight,
          boxOverflows: box.scrollHeight > box.clientHeight + 1,
        };
      });
      assert.equal(before.pageScrolls, true);
      assert.equal(before.boxOverflows, false);

      // Populate 500 rows: List must re-resolve to the inner scroll area and render scrolled rows.
      await page.getByTestId('populate-500').click();
      await page.getByTestId('row-0').waitFor({ timeout: 2000 });

      await page.evaluate(() => {
        const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
        box.scrollTop = 10_100;
      });
      await page.getByTestId('row-250').waitFor({ timeout: 2000 });
      assert.equal((await page.getByTestId('row-250').textContent())?.trim(), 'Row 250');

      await page.evaluate(() => {
        const box = document.querySelector('[data-testid="host-box"]') as HTMLElement;
        box.scrollTop = 19_600;
      });
      await page.getByTestId('row-490').waitFor({ timeout: 2000 });
      assert.equal((await page.getByTestId('row-490').textContent())?.trim(), 'Row 490');
    } finally {
      await page.close();
    }
  });

  test('Bug 1 (overflow-x: auto wrapper): <List> ignores non-vertically-overflowing wrapper and follows window scroll', async () => {
    const page = await openPage(`/${renderer}/overflow-x-only?mode=list`);
    try {
      await page.getByTestId('row-0').waitFor();
      // Confirm CSS really computed overflow-y: auto on the wrapper while it only overflows horizontally.
      const wrapState = await page.evaluate(() => {
        const wrap = document.querySelector('[data-testid="h-scroll"]') as HTMLElement;
        return {
          computedOverflowY: getComputedStyle(wrap).overflowY,
          overflowsX: wrap.scrollWidth > wrap.clientWidth,
          overflowsY: wrap.scrollHeight > wrap.clientHeight + 1,
        };
      });
      assert.equal(wrapState.computedOverflowY, 'auto');
      assert.equal(wrapState.overflowsX, true);
      assert.equal(wrapState.overflowsY, false);

      await page.evaluate(() => window.scrollTo(0, 4300));
      await page.getByTestId('row-100').waitFor({ timeout: 2000 });
      assert.equal((await page.getByTestId('row-100').textContent())?.trim(), 'Row 100');

      await page.evaluate(() => window.scrollTo(0, 7700));
      await page.getByTestId('row-190').waitFor({ timeout: 2000 });
      assert.equal((await page.getByTestId('row-190').textContent())?.trim(), 'Row 190');
    } finally {
      await page.close();
    }
  });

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

  test('Full-page app keeps window scrolling for <List> and viewport height for ScreenStack (with and without tab bar space)', async () => {
    const listPage = await openPage(`/${renderer}/full?mode=list`);
    try {
      await listPage.getByTestId('row-0').waitFor();
      await listPage.evaluate(() => window.scrollTo(0, 4100));
      await listPage.getByTestId('row-100').waitFor({ timeout: 2000 });
      assert.equal((await listPage.getByTestId('row-100').textContent())?.trim(), 'Row 100');
    } finally {
      await listPage.close();
    }

    // Without tab bar spacer: full 100vh (900px).
    const plainStackPage = await openPage(`/${renderer}/full?mode=stack`);
    try {
      await plainStackPage.getByTestId('screen-home').waitFor();
      const height = await plainStackPage.evaluate(
        () => (document.getElementById('bn-tab-main') as HTMLElement).getBoundingClientRect().height,
      );
      assert.equal(height, VIEWPORT.height, 'full-page ScreenStack without tab bar uses 100vh');
    } finally {
      await plainStackPage.close();
    }

    // With 57px .bake-ui-tabbar-space sibling: calc(100vh - 57px) = 843px, including activated hidden tab.
    const stackPage = await openPage(`/${renderer}/full?mode=stack&tabs=1`);
    try {
      await stackPage.getByTestId('screen-home').waitFor();
      const firstTabHeight = await stackPage.evaluate(
        () => (document.getElementById('bn-tab-main') as HTMLElement).getBoundingClientRect().height,
      );
      assert.equal(firstTabHeight, VIEWPORT.height - 57, 'full-page ScreenStack subtracts .bake-ui-tabbar-space');

      await stackPage.getByTestId('switch-tab-b').click();
      await stackPage.getByTestId('screen-second-tab').waitFor();
      const secondTabHeight = await stackPage.evaluate(
        () => (document.getElementById('bn-tab-other') as HTMLElement).getBoundingClientRect().height,
      );
      assert.equal(secondTabHeight, VIEWPORT.height - 57, 'activated hidden tab subtracts .bake-ui-tabbar-space');
    } finally {
      await stackPage.close();
    }
  });
});
