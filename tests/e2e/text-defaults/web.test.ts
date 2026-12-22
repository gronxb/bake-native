// #576: text without a style has one look, whichever renderer drew it.
// The same page built with React and Octane, and written in plain JS with core's own tag and only the
// sheet `bake build` puts first in every web build (packages/core/src/controls.css).
// The native side of the same laws: native/rust/crates/bake-core/tests/text_defaults.rs.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run text-defaults/web.test.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const bakeBin = join(repo, 'packages/cli/dist/bake.js');

const renderers = ['react', 'octane'] as const;
const pages = [...renderers, 'plain'] as const;
type PageName = (typeof pages)[number];

/** One source for both renderers: they differ only in the package name. */
const appSource = (renderer: string) => `
import { Pressable, Text, TextInput, View } from '@bake-native/${renderer}';

export function App() {
  return (
    <View testID="page">
      <Text testID="outer">Outer <Text testID="nested">nested</Text> tail</Text>
      <Text testID="newline">{'one\\ntwo'}</Text>
      <Pressable accessibilityLabel="Press">
        <Text testID="pressable-text">Press</Text>
      </Pressable>
      <View testID="block">
        <Text testID="in-block">In a block</Text>
      </View>
      <TextInput testID="input" accessibilityLabel="Field" value="Field" />
    </View>
  );
}
`;
const octaneSource = appSource('octane')
  .replace('export function App() {\n  return (', 'export function App() @{')
  .replace(/\n {2}\);\n\}\n$/, '\n}\n');

const plainHtml = () => `<!doctype html>
<html><head><meta charset="utf-8" />
<style>${readFileSync(join(repo, 'packages/core/src/controls.css'), 'utf8')}</style>
</head><body><div id="root"></div><script type="module">
  const add = (parent, tag, id, text) => {
    const el = document.createElement(tag);
    if (id) el.dataset.testid = id;
    if (text) el.append(text);
    return parent.appendChild(el);
  };
  const page = add(document.getElementById('root'), 'div', 'page');
  page.style.cssText = 'display: flex; flex-direction: column';
  const outer = add(page, 'bake-text', 'outer', 'Outer ');
  add(outer, 'bake-text', 'nested', 'nested');
  outer.append(' tail');
  add(page, 'bake-text', 'newline', 'one\\ntwo');
  const press = add(page, 'button');
  press.className = 'bake-pressable';
  press.style.cssText = 'display: flex; font: inherit';
  add(press, 'bake-text', 'pressable-text', 'Press');
  add(add(page, 'div', 'block'), 'bake-text', 'in-block', 'In a block');
</script></body></html>`;

const TEXTS = ['outer', 'nested', 'newline', 'pressable-text', 'in-block'] as const;
const PROPERTIES = [
  'font-family',
  'font-size',
  'white-space',
  'border-top-width',
  'border-top-style',
  'display',
  'box-sizing',
] as const;
type Style = Record<(typeof PROPERTIES)[number], string>;

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

let tempDir: string;
let server: Server;
let browser: Browser;
const opened = {} as Record<PageName, Page>;

async function build(renderer: (typeof renderers)[number]) {
  const app = join(tempDir, renderer);
  mkdirSync(join(app, 'src'), { recursive: true });
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      name: `text-defaults-${renderer}`,
      private: true,
      type: 'module',
      dependencies: { [`@bake-native/${renderer}`]: 'workspace:*' },
    }),
  );
  if (renderer === 'react') writeFileSync(join(app, 'src/App.tsx'), appSource('react'));
  else writeFileSync(join(app, 'src/App.tsrx'), octaneSource);
  await promisify(execFile)(
    process.execPath,
    [bakeBin, 'build', '--root', app, '--target', 'web', '--out', join(app, 'out')],
    { cwd: repo },
  );
}

beforeAll(async () => {
  const outRoot = join(here, '..', '.out');
  mkdirSync(outRoot, { recursive: true });
  tempDir = mkdtempSync(join(outRoot, 'text-defaults-'));
  browser = await chromium.launch();
  // Both builds end before a failure of one is reported, so nothing holds the directory afterwards.
  for (const result of await Promise.allSettled(renderers.map(build))) {
    if (result.status === 'rejected') throw result.reason;
  }
  server = createServer((req, res) => {
    const [, name, ...rest] = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.split('/');
    const file = rest.join('/') || 'index.html';
    try {
      const body = name === 'plain' ? plainHtml() : readFileSync(join(tempDir, name, 'out/web', file));
      res.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  await Promise.all(
    pages.map(async (name) => {
      const page = (opened[name] = await browser.newPage());
      await page.goto(`http://127.0.0.1:${address.port}/${name}/`);
      await page.getByTestId('in-block').waitFor();
    }),
  );
}, 120_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}, 60_000);

/** The page with `css` as the app's first sheet: it wins by specificity, never by order.
 *  A cascade layer goes last, as in a real bundle, where core's sheet is always the first. */
async function withCss<T>(name: PageName, css: string, read: (page: Page) => Promise<T>): Promise<T> {
  const page = opened[name];
  await page.evaluate(
    ([text, layered]) => {
      let style = document.querySelector('style[data-case]');
      if (!style) {
        style = document.createElement('style');
        style.setAttribute('data-case', '');
      }
      if (layered) document.head.append(style);
      else document.head.prepend(style);
      style.textContent = text;
    },
    [`[data-testid="block"] { display: block } ${css}`, css.startsWith('@layer')] as const,
  );
  return read(page);
}

const textStyles = (name: PageName, css = '') =>
  withCss(name, css, (page) =>
    page.evaluate(
      ([ids, names]) =>
        Object.fromEntries(
          ids.map((id) => {
            const style = getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!);
            return [id, Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n)]))];
          }),
        ),
      [TEXTS, PROPERTIES] as const,
    ),
  ) as Promise<Record<(typeof TEXTS)[number], Style>>;

const pick = (styles: Awaited<ReturnType<typeof textStyles>>, property: keyof Style) =>
  Object.fromEntries(TEXTS.map((id) => [id, styles[id][property]]));
const everywhere = (value: string) => Object.fromEntries(TEXTS.map((id) => [id, value]));

describe.each(pages)('text without a style: %s', (name) => {
  // No page resets `body`, here or in text_defaults.rs, so web and native start at the same point.
  test('starts inside the default body margin', async () => {
    const origin = await withCss(name, '', (page) =>
      page.getByTestId('outer').evaluate((el) => {
        const { x, y } = el.getBoundingClientRect();
        return { x, y };
      }),
    );
    assert.deepEqual(origin, { x: 8, y: 8 });
  });

  test('is in the system font', async () => {
    assert.deepEqual(pick(await textStyles(name), 'font-family'), everywhere('system-ui'));
  });

  test('is 16px, the CSS initial font size', async () => {
    assert.deepEqual(pick(await textStyles(name), 'font-size'), everywhere('16px'));
  });

  test('collapses white space, so a newline in a string is a space', async () => {
    assert.deepEqual(pick(await textStyles(name), 'white-space'), everywhere('normal'));
    const lines = await withCss(name, '', (page) =>
      page.getByTestId('newline').evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      }),
    );
    assert.equal(lines, 1);
  });

  test('has the initial border: a width alone draws none', async () => {
    assert.deepEqual(pick(await textStyles(name), 'border-top-style'), everywhere('none'));
    const styles = await textStyles(name, TEXTS.map((id) => `[data-testid="${id}"]`) + ' { border-width: 3px }');
    assert.deepEqual(pick(styles, 'border-top-width'), everywhere('0px'));
  });

  test('is a block outside, and an inline run inside another text', async () => {
    assert.deepEqual(pick(await textStyles(name), 'display'), { ...everywhere('block'), nested: 'inline' });
  });

  test.each(['html', 'body', ':root'])('takes the font, size and white space of the app from %s', async (selector) => {
    const css = `${selector} { font-family: Georgia; font-size: 20px; white-space: pre-wrap }`;
    const styles = await textStyles(name, css);
    assert.deepEqual(
      ['font-family', 'font-size', 'white-space'].map((p) => pick(styles, p as keyof Style)),
      ['Georgia', '20px', 'pre-wrap'].map(everywhere),
    );
  });

  // Tailwind apps (both shadcn templates) set the font here. Any rule outside a layer would beat it.
  test('takes the font of the app from html in a cascade layer', async () => {
    const styles = await textStyles(name, '@layer base { html { font-family: Georgia } }');
    assert.deepEqual(pick(styles, 'font-family'), everywhere('Georgia'));
  });

  test('does not read --font-sans by itself', async () => {
    const styles = await textStyles(name, ':root { --font-sans: Georgia }');
    assert.deepEqual(pick(styles, 'font-family'), everywhere('system-ui'));
  });
});

test.each(['octane', 'plain'] as const)('%s and React compute the same style for every text', async (name) => {
  assert.deepEqual(await textStyles(name), await textStyles('react'));
});

// #576 leaves TextInput alone. This states what it has today, so the text change cannot move it.
test.each([
  ['react', { padding: '0px', 'border-top-width': '0px', 'border-top-style': 'solid' }],
  ['octane', { padding: '1px 2px', 'border-top-width': '2px', 'border-top-style': 'inset' }],
] as const)('TextInput keeps its own defaults: %s', async (name, box) => {
  const names = ['font-family', 'font-size', 'box-sizing', 'padding', 'border-top-width', 'border-top-style'];
  const style = await withCss(name, '', (page) =>
    page.getByTestId('input').evaluate((el, list) => {
      const computed = getComputedStyle(el);
      return Object.fromEntries(list.map((n) => [n, computed.getPropertyValue(n)]));
    }, names),
  );
  assert.deepEqual(style, { 'font-family': 'Arial', 'font-size': '13.3333px', 'box-sizing': 'border-box', ...box });
});
