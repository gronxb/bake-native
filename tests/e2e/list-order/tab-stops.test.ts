// What counts as a stop for Tab, in Chromium. The core asks it between the two runs of rows of a scrolled
// `List` and in an open `Modal`, and both have to agree.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run list-order/tab-stops.test.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { build } from 'vite';

const core = join(import.meta.dirname, '../../../packages/core/src').replaceAll('\\', '/');
const ENTRY = `
export { keepTabOrder } from '${core}/web-tab-order.js';
export { syncOverlay } from '${core}/web-overlay.js';
`;

/** The html of one element, and whether Tab stops at it. */
const CASES: [string, string, boolean][] = [
  ['a button', '<button id="x">x</button>', true],
  ['a disabled button', '<button id="x" disabled>x</button>', false],
  ['a button in a disabled fieldset', '<fieldset disabled><button id="x">x</button></fieldset>', false],
  ['a button with aria-disabled', '<button id="x" aria-disabled="true">x</button>', false],
  ['a button with tabindex -1', '<button id="x" tabindex="-1">x</button>', false],
  ['a hidden button', '<button id="x" style="display:none">x</button>', false],
  ['an invisible button', '<button id="x" style="visibility:hidden">x</button>', false],
  ['an inert button', '<button id="x" inert>x</button>', false],
  ['a button in an inert box', '<div inert><button id="x">x</button></div>', false],
  ['a box with tabindex 0', '<div id="x" tabindex="0">x</div>', true],
  ['a link', '<a id="x" href="#y">x</a>', true],
  ['a link without an address', '<a id="x">x</a>', false],
  ['a link without an address, with tabindex 0', '<a id="x" tabindex="0">x</a>', true],
  ['a link in a drawing', '<svg><a id="x" href="#y"><text y="9">x</text></a></svg>', true],
  ['editable text', '<div id="x" contenteditable>x</div>', true],
  ['editable text with tabindex 0', '<div id="x" contenteditable tabindex="0">x</div>', true],
  ['editable text with tabindex -1', '<div id="x" contenteditable tabindex="-1">x</div>', false],
  ['text that is not editable', '<div id="x" contenteditable="false">x</div>', false],
  ['hidden editable text', '<div id="x" contenteditable style="display:none">x</div>', false],
  ['inert editable text', '<div id="x" contenteditable inert>x</div>', false],
  ['editable text in editable text', '<div id="x" contenteditable><p id="y" contenteditable>x</p></div>', true],
];

let browser: Browser;
let script: string;

beforeAll(async () => {
  const id = join(import.meta.dirname, 'tab-stops-entry.js').replaceAll('\\', '/');
  const result = await build({
    configFile: false,
    root: import.meta.dirname,
    logLevel: 'error',
    plugins: [
      {
        name: 'entry',
        enforce: 'pre',
        resolveId: (source) => (source.replaceAll('\\', '/') === id ? id : null),
        load: (path) => (path === id ? ENTRY : null),
      },
    ],
    build: { write: false, minify: false, lib: { entry: id, formats: ['iife'], name: 'core' } },
  });
  const [output] = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  script = output!.output.find((item) => item.type === 'chunk')!.code!;
  browser = await chromium.launch();
}, 60_000);

afterAll(() => browser?.close());

async function withPage(html: string, use: (page: Page) => Promise<void>) {
  const page = await browser.newPage();
  try {
    await page.setContent(`<body>${html}</body>`);
    await page.addScriptTag({ content: script });
    await use(page);
  } finally {
    await page.close();
  }
}

const focused = (page: Page) => page.evaluate(() => document.activeElement?.id ?? '');
const button = (id: string) => `<button id="${id}">${id}</button>`;

/** Rows from top to bottom: `a`, then what is tested, then `b`. The document starts with the second. */
const slot = (row: number, html: string) =>
  `<div data-bake-slot="${row}" style="position:absolute;top:${row * 40}px">${html}</div>`;
const list = (html: string) =>
  `${button('before')}<div id="list" data-bake-virtual="" style="position:relative;height:200px">${slot(1, html)}${slot(2, button('b'))}${slot(0, button('a'))}</div>${button('after')}`;
const keep = (page: Page) =>
  page.evaluate(() => (globalThis as any).core.keepTabOrder(document.getElementById('list')) && undefined);

describe('between the runs of a scrolled list', () => {
  for (const [name, html, stops] of CASES) {
    test.concurrent(`Tab ${stops ? 'stops at' : 'passes'} ${name}`, () =>
      withPage(list(html), async (page) => {
        await keep(page);
        await page.locator('#a').focus();
        await page.keyboard.press('Tab');
        assert.equal(await focused(page), stops ? 'x' : 'b');
        if (!stops) return;
        await page.keyboard.press('Shift+Tab');
        assert.equal(await focused(page), 'a');
      }));
  }

  // Octane keeps the rows of a List with its own scroll area in one child of it.
  const inChild = (html: string) =>
    list(html)
      .replace('height:200px">', 'height:200px"><div style="position:relative;height:400px">')
      .replace(`</div>${button('after')}`, `</div></div>${button('after')}`);
  // Its rows are not rows of the outer list.
  const nested = `<div data-bake-virtual="" id="inner"><div>${slot(0, button('c'))}${slot(1, button('d'))}</div></div>`;
  for (const [name, html, rows] of [
    ['the rows in a child of the list', inChild(button('x')), ['a', 'x', 'b']],
    ['the rows in a child of the list, one with a List in it', inChild(nested), ['a', 'c', 'd', 'b']],
    ['the rows of the list, one with a List in it', list(nested), ['a', 'c', 'd', 'b']],
  ] as const)
    test.concurrent(`Tab goes through ${name}, and back`, () =>
      withPage(html, async (page) => {
        await keep(page);
        await page.evaluate(() => {
          const inner = document.getElementById('inner');
          if (inner) (globalThis as any).core.keepTabOrder(inner);
        });
        const order = ['before', ...rows, 'after'];
        const walk = async (key: string) => {
          const at = [await focused(page)];
          for (let i = 1; i < order.length; i++) {
            await page.keyboard.press(key);
            at.push(await focused(page));
          }
          return at;
        };
        await page.locator('#before').focus();
        assert.deepEqual(await walk('Tab'), order);
        assert.deepEqual(await walk('Shift+Tab'), order.toReversed());
      }));

  test.concurrent('nothing stays inert, whatever happens to the Tab', () =>
    withPage(list(button('x')), async (page) => {
      await keep(page);
      const inert = () => page.evaluate(() => (globalThis as any).slots.filter((el: HTMLElement) => el.inert).length);
      await page.evaluate(() => {
        (globalThis as any).slots = [...document.querySelectorAll('[data-bake-slot]')];
      });
      for (const [what, run] of [
        ['moves on', () => {}],
        ['is cancelled', () => addEventListener('keydown', (e) => e.preventDefault(), { once: true })],
        [
          'meets a handler that throws',
          () =>
            addEventListener(
              'keydown',
              () => {
                throw new Error('from the app');
              },
              { once: true },
            ),
        ],
        [
          'removes the list',
          () => addEventListener('keydown', () => document.getElementById('list')!.remove(), { once: true }),
        ],
      ] as const) {
        await page.locator('#b').focus();
        await page.evaluate(run);
        await page.keyboard.press('Tab');
        await page.waitForTimeout(30);
        assert.equal(await inert(), 0, `Tab ${what}`);
      }
    }));

  test.concurrent('a row that the app made inert stays inert', () =>
    withPage(list(button('x')), async (page) => {
      await keep(page);
      await page.evaluate(() => (document.querySelector<HTMLElement>('[data-bake-slot="0"]')!.inert = true));
      await page.locator('#b').focus();
      await page.keyboard.press('Tab');
      assert.equal(await focused(page), 'after');
      await page.waitForTimeout(30);
      assert.equal(await page.locator('[inert]').count(), 1);
    }));

  test.concurrent('without the list Tab is the browser again', () =>
    withPage(list(button('x')), async (page) => {
      await page.evaluate(() => (globalThis as any).core.keepTabOrder(document.getElementById('list'))());
      await page.locator('#a').focus();
      await page.keyboard.press('Tab');
      assert.equal(await focused(page), 'after');
    }));
});

describe('in an open Modal', () => {
  /** Opens a layer around `html` as the renderers do. */
  const open = (page: Page) =>
    page.evaluate(
      () =>
        (globalThis as any).core.syncOverlay(document.querySelector('.bake-modal'), {
          level: 0,
          passThrough: false,
          trapFocus: true,
        }) && undefined,
    );
  const modal = (html: string) => `<div id="root">${button('page')}<div class="bake-modal">${html}</div></div>`;

  for (const [name, html, stops] of CASES) {
    test.concurrent(`Tab ${stops ? 'stops at' : 'passes'} ${name}`, () =>
      withPage(modal(button('a') + html + button('b')), async (page) => {
        await open(page);
        await page.locator('#a').focus();
        await page.keyboard.press('Tab');
        assert.equal(await focused(page), stops ? 'x' : 'b');
        if (!stops) return;
        await page.keyboard.press('Shift+Tab');
        assert.equal(await focused(page), 'a');
      }));
  }

  const text = '<div id="x" contenteditable>x</div>';
  for (const [where, html, order] of [
    ['first', text + button('a') + button('b'), ['x', 'a', 'b']],
    ['between', button('a') + text + button('b'), ['a', 'x', 'b']],
    ['last', button('a') + button('b') + text, ['a', 'b', 'x']],
  ] as const) {
    test.concurrent(`editable text that comes ${where} is part of the round`, () =>
      withPage(modal(html), async (page) => {
        await open(page);
        const round = async (key: string) => {
          await page.locator('#a').focus();
          const at = [];
          for (let i = 0; i < 3; i++) {
            await page.keyboard.press(key);
            at.push(await focused(page));
          }
          return at.join(' ');
        };
        const from = (list: readonly string[]) => [1, 2, 3].map((i) => list[(list.indexOf('a') + i) % 3]).join(' ');
        assert.equal(await round('Tab'), from(order));
        assert.equal(await round('Shift+Tab'), from([...order].reverse()));
      }));
  }
});
