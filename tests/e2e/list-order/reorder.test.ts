// A scrolled `List` that got rows above has its slots turned round in the document. Back at the top it puts
// them in order, but not while the user is busy in a row: moving an element breaks the syllable that is
// being typed, drops a selection, and a pressed control gets no click. In Chromium.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run list-order/reorder.test.ts
import assert from 'node:assert/strict';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { buildApps, renderers } from './app.ts';

let apps: Awaited<ReturnType<typeof buildApps>>;
let browser: Browser;

beforeAll(async () => {
  apps = await buildApps();
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await apps?.close();
}, 60_000);

const ROW = 64;
const ADDED = 18;
// Both are on the screen before the window reaches the first row, and after it: the mouse must not have to
// scroll to them. The document has the higher rows, from 18 on, before the lower ones.
const ROWS = { 'the higher rows': 20, 'the lower rows': 17 };

async function scrollTo(page: Page, row: number) {
  await page.evaluate((y) => {
    const list = document.querySelector<HTMLElement>('[data-bake-virtual]')!;
    if (getComputedStyle(list).overflowY === 'auto') list.scrollTop = y;
    else window.scrollTo(0, list.getBoundingClientRect().top + scrollY + y);
  }, row * ROW);
  await page.waitForTimeout(200);
}

/** The rows in the order of the document. */
const order = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-bake-virtual] input')].map((el) =>
      Number(el.getAttribute('aria-label')!.slice(4)),
    ),
  );
const breaks = (rows: number[]) => rows.filter((row, i) => i > 0 && row < rows[i - 1]!).length;
const field = (page: Page, row: number) => page.locator(`input[aria-label="Row ${row}"]`);

/** A list that is turned round, just before its window reaches the first row. */
async function open(renderer: (typeof renderers)[number], kind: string) {
  const page = await browser.newPage({ viewport: { width: 400, height: 844 } });
  await page.goto(apps.url[renderer]);
  await page.waitForFunction(() => 'setList' in globalThis);
  const setList = (from: number) =>
    page.evaluate(([k, f]) => (globalThis as any).setList({ kind: k, from: f }), [kind, from] as const);
  await setList(ADDED);
  await field(page, ADDED).waitFor();
  await scrollTo(page, 29);
  await setList(0);
  await scrollTo(page, 16);
  await page.evaluate(() => {
    const lost: string[] = [];
    (globalThis as any).lost = lost;
    for (const type of ['blur', 'focusout']) document.addEventListener(type, () => lost.push(type), true);
  });
  return page;
}

/** Scrolls to the top while a row is in use. Nothing may move. */
async function toTop(page: Page) {
  await scrollTo(page, 12);
  await scrollTo(page, 11.5);
  const rows = await order(page);
  assert.equal(Math.min(...rows), 0, 'the window is at the first row');
  assert.equal(breaks(rows), 1, `still turned: ${rows}`);
}

/** The next scroll puts the rows in order, with the same elements. */
async function inOrder(page: Page, used: Locator) {
  await used.evaluate((el) => ((el as any).mark = 'same'));
  await scrollTo(page, 11);
  const rows = await order(page);
  assert.deepEqual(
    rows,
    rows.map((_, i) => i),
  );
  assert.equal(await used.evaluate((el) => (el as any).mark), 'same');
}

/** Puts a line of text into the row. It takes no focus. */
async function addText(page: Page, row: number, style = '') {
  const slot = field(page, row).locator('xpath=ancestor::*[@data-bake-slot]');
  await slot.evaluate((el, css) => {
    const p = document.createElement('p');
    p.textContent = 'hello';
    p.style.cssText = `margin:0;height:30px;${css}`;
    el.append(p);
  }, style);
  return slot.locator('p');
}

async function down(page: Page, target: Locator) {
  await target.hover();
  await page.mouse.down();
}

for (const renderer of renderers) {
  for (const kind of ['page', 'own']) {
    const check = (name: string, run: (page: Page) => Promise<void>) =>
      test.concurrent(name, async () => {
        const page = await open(renderer, kind);
        try {
          assert.equal(breaks(await order(page)), 1, 'the list starts turned');
          await run(page);
        } finally {
          await page.close();
        }
      });

    describe(`${renderer}, ${kind}`, () => {
      check('without anything in use the list is in order at the top', async (page) => {
        await inOrder(page, field(page, 13));
      });

      for (const [where, row] of Object.entries(ROWS)) {
        check(`a syllable that is being typed in ${where} goes on`, async (page) => {
          const input = field(page, row);
          await input.focus();
          const client = await page.context().newCDPSession(page);
          await client.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
          await toTop(page);
          await client.send('Input.insertText', { text: '한' });
          assert.equal(await input.inputValue(), '한');
          assert.equal(await input.evaluate((el: HTMLInputElement) => el.selectionStart), 1);
          assert.equal(await input.evaluate((el) => el === document.activeElement), true);
          assert.deepEqual(await page.evaluate(() => (globalThis as any).lost), []);
          await input.evaluate((el) => el.blur());
          await inOrder(page, input);
        });

        check(`a text selection in ${where} stays`, async (page) => {
          const text = await addText(page, row);
          await text.evaluate((el) => getSelection()!.selectAllChildren(el));
          await toTop(page);
          assert.equal(await page.evaluate(() => String(getSelection())), 'hello');
          await page.evaluate(() => getSelection()!.removeAllRanges());
          await inOrder(page, text);
        });

        check(`a press in ${where} gets its click`, async (page) => {
          const text = await addText(page, row, 'user-select:none');
          await text.evaluate((el) => el.addEventListener('click', () => ((globalThis as any).clicked = true)));
          await down(page, text);
          await toTop(page);
          await text.hover();
          await page.mouse.up();
          assert.equal(await page.evaluate(() => (globalThis as any).clicked), true);
          await inOrder(page, text);
        });
      }

      for (const [what, type] of [
        ['is cancelled', 'pointercancel'],
        ['loses its window', 'blur'],
      ] as const) {
        check(`a press that ${what} holds nothing back`, async (page) => {
          const text = await addText(page, 20, 'user-select:none');
          await down(page, text);
          await toTop(page);
          await page.evaluate((t) => window.dispatchEvent(new Event(t)), type);
          await inOrder(page, text);
        });
      }

      check('a render while the focus goes from one field to the next moves nothing', async (page) => {
        await field(page, 20).focus();
        await toTop(page);
        await page.evaluate((k) => {
          const g = globalThis as any;
          document.addEventListener('focusout', () => g.setList({ kind: k, from: 0 }), { once: true });
          document.addEventListener(
            'focusin',
            () => {
              g.during = [...document.querySelectorAll('[data-bake-virtual] input')].map((el) =>
                Number(el.getAttribute('aria-label')!.slice(4)),
              );
            },
            { once: true },
          );
        }, kind);
        await page.locator('input[aria-label="before"]').evaluate((el) => el.focus({ preventScroll: true }));
        assert.equal(breaks(await page.evaluate(() => (globalThis as any).during)), 1);
        assert.equal(await page.evaluate(() => document.activeElement!.getAttribute('aria-label')), 'before');
        await inOrder(page, field(page, 20));
      });
    });
  }
}
