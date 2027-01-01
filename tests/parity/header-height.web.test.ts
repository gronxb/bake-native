// The space a Header takes on the web is the number the core uses on native
// (`native_header_height` in native/rust/crates/bake-core/src/layout/measure.rs): 44 px, 56 px with a
// large title, nothing when it is transparent or hidden. Its content never changes that.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { chromium } = createRequire(join(repoRoot, 'tests/e2e/package.json'))('playwright');
const run = promisify(execFile);

const ITEMS = `[{ id: 'add', title: 'Add', badge: 3 }]`;
const ICON_ITEMS = `[{ id: 'star', systemImage: 'star.fill', badge: 3 }]`;
/** name, props, the space it takes in the page, the height of the bar itself */
const CASES = [
  ['plain', `title="Inbox"`, 44, 44],
  ['large', `title="Inbox" largeTitle`, 56, 56],
  ['no-shadow', `title="Inbox" shadowVisible={false}`, 44, 44],
  ['large-no-shadow', `title="Inbox" largeTitle shadowVisible={false}`, 56, 56],
  ['items', `title="Inbox" leftItems={${ITEMS}} rightItems={${ITEMS}}`, 44, 44],
  ['icon-items', `title="Inbox" rightItems={${ICON_ITEMS}}`, 44, 44],
  ['large-items', `title="Inbox" largeTitle rightItems={${ITEMS}}`, 56, 56],
  ['long', `title="${'A title that needs several lines '.repeat(6).trim()}"`, 44, 44],
  ['empty', '', 44, 44],
  ['transparent', `title="Inbox" transparent`, 0, 44],
  ['large-transparent', `title="Inbox" transparent largeTitle`, 0, 56],
  ['hidden', `title="Inbox" hidden`, 0, null],
] as const;

const RENDERERS = {
  react: {
    file: 'src/App.tsx',
    source: `import { View } from '@bake-native/react';
import { Header } from '@bake-native/react/ui';
export default function App() {
  return (<View>${CASES.map(([id, props]) => `<View testID="${id}"><Header ${props} /></View>`).join('')}</View>);
}
`,
  },
  octane: {
    file: 'src/App.tsrx',
    source: `import { Header } from '@bake-native/octane/ui';
export function App() @{
  <view>${CASES.map(([id, props]) => `<view testID="${id}"><Header ${props} /></view>`).join('')}</view>
}
`,
  },
};

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

describe.each(Object.entries(RENDERERS))('%s', (renderer, { file, source }) => {
  let root = '';
  let server: Server | undefined;
  let heights: Record<string, [number, number | null]> = {};
  let look: string[] = [];
  let itemLooks: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), `bake-header-height-${renderer}-`));
    symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'header-height-test', type: 'module' }));
    writeFileSync(join(root, file), source);
    const out = join(root, 'dist');
    const cli = join(repoRoot, 'packages/cli/dist/bake.js');
    await run(process.execPath, [cli, 'build', '--root', root, '--target', 'web', '--out', out], { cwd: repoRoot });
    const web = join(out, 'web');
    server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const asset = resolve(web, `.${path === '/' ? '/index.html' : path}`);
      if (!asset.startsWith(web + sep)) return void res.writeHead(404).end();
      try {
        const body = readFileSync(asset);
        res.writeHead(200, { 'Content-Type': MIME[extname(asset)] ?? 'application/octet-stream' }).end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    await page.getByTestId('plain').locator('header').waitFor();
    // As Tailwind's base styles set it. The bar's height may not follow the page's line height.
    await page.addStyleTag({ content: 'body { line-height: 1.5 }' });
    heights = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('[data-testid]')].map((box) => [
          (box as HTMLElement).dataset.testid,
          [box.getBoundingClientRect().height, box.querySelector('header')?.getBoundingClientRect().height ?? null],
        ]),
      ),
    );
    look = await page.evaluate(() => {
      const style = window.getComputedStyle(document.querySelector('[data-testid="plain"] header')!);
      return [style.borderBottomWidth, style.borderBottomStyle, style.backgroundColor];
    });
    itemLooks = await page.evaluate(() =>
      Object.fromEntries(
        ['items', 'icon-items'].map((id) => {
          const button = document.querySelector(`[data-testid="${id}"] header button`);
          if (!button) throw new Error(`setup failed: the ${id} header has no button`);
          const { backgroundColor, borderTopWidth, paddingLeft, color, fontSize, height } =
            window.getComputedStyle(button);
          return [id, { backgroundColor, borderTopWidth, paddingLeft, color, fontSize, height }];
        }),
      ),
    );
    await page.close();
  });
  afterAll(async () => {
    if (server) await new Promise<void>((done) => server!.close(() => done()));
    if (root) rmSync(root, { recursive: true, force: true });
  });

  // The app renders nothing else of the UI library, so the header brings its own stylesheet.
  test('the header alone has its border and background', () => {
    expect(look).toEqual(['1px', 'solid', 'rgba(249, 249, 249, 0.85)']);
  });

  // The page's own look of a plain `<button>` (controls.css) may not reach the header's items.
  test.each([
    ['items', '4px'],
    ['icon-items', '0px'],
  ])('the buttons of the %s header are plain tinted text or symbols', (id, paddingLeft) => {
    expect(itemLooks[id]).toEqual({
      backgroundColor: 'rgba(0, 0, 0, 0)',
      borderTopWidth: '0px',
      paddingLeft,
      color: 'rgb(0, 122, 255)',
      fontSize: '16px',
      height: '32px',
    });
  });

  test.each(CASES)('a %s header has the native height', (id, _props, space, bar) => {
    expect(heights[id]).toEqual([space, bar]);
  });
});
