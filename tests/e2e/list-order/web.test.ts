// Tab and Shift+Tab meet the rows of a scrolled `List` in the order of the screen, in Chromium.
// Scrolling gives the slot of a row that left to the row that came in, so the order of the slots in the
// document is not the order on the screen.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run list-order/web.test.ts
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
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
// Rows 29 to 42 are on the screen, and the break of the slots is between rows 41 and 42.
const Y = 1856;
const LAST = 999;

const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');

/** Waits until the list has the row of the new place, and the scroll is over. */
async function scrollTo(page: Page, y: number) {
  await page.evaluate(async (top) => {
    const list = document.querySelector<HTMLElement>('[data-bake-virtual]')!;
    const own = getComputedStyle(list).overflowY === 'auto';
    if (own) list.scrollTop = top;
    else window.scrollTo(0, list.getBoundingClientRect().top + scrollY + top);
  }, y);
  await page.locator(`input[aria-label="Row ${Math.floor(y / ROW)}"]`).waitFor({ state: 'attached' });
  await page.waitForTimeout(300);
}

async function open(renderer: (typeof renderers)[number], kind: string) {
  const page = await browser.newPage({ viewport: { width: 400, height: 844 } });
  await page.goto(apps.url[renderer]);
  await page.waitForFunction(() => 'setList' in globalThis);
  await page.evaluate(([k, h]) => (globalThis as any).setList({ kind: k, itemHeight: h }), [kind, ROW] as const);
  await page.locator('input[aria-label="Row 0"]').waitFor();
  return page;
}

for (const renderer of renderers) {
  for (const kind of ['page', 'own', 'recycle', 'modal']) {
    describe(`${renderer}, ${kind}`, () => {
      test.concurrent('Tab goes down row by row, Shift+Tab goes up', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, Y);
          await page.locator('input[aria-label="Row 30"]').click();
          const down: string[] = [];
          for (let i = 0; i < 14; i++) {
            await page.keyboard.press('Tab');
            down.push(await focused(page));
          }
          assert.deepEqual(
            down,
            Array.from({ length: 14 }, (_, i) => `Row ${31 + i}`),
          );
          const up: string[] = [];
          for (let i = 0; i < 14; i++) {
            await page.keyboard.press('Shift+Tab');
            up.push(await focused(page));
          }
          assert.deepEqual(
            up,
            Array.from({ length: 14 }, (_, i) => `Row ${43 - i}`),
          );
        } finally {
          await page.close();
        }
      });

      test.concurrent('Tab enters a scrolled list at its first mounted row', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, Y);
          const first = await page.evaluate(() => {
            (document.querySelector('input[aria-label="before"]') as HTMLElement).focus({ preventScroll: true });
            const rows = [...document.querySelectorAll('input[aria-label^="Row "]')];
            return Math.min(...rows.map((row) => Number(row.getAttribute('aria-label')!.slice(4))));
          });
          await page.keyboard.press('Tab');
          assert.equal(await focused(page), `Row ${first}`);
        } finally {
          await page.close();
        }
      });

      test.concurrent('Tab selects the text of the field it comes to, so typing replaces it', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, Y);
          for (const text of ['a', 'b']) {
            await page.locator('input[aria-label="Row 30"]').click();
            for (let row = 31; row <= 44; row++) {
              await page.keyboard.press('Tab');
              await page.keyboard.type(text);
              assert.equal(await page.locator(`input[aria-label="Row ${row}"]`).inputValue(), text);
            }
          }
        } finally {
          await page.close();
        }
      });

      test.concurrent('Tab leaves the list after its last row, and Shift+Tab comes back to it', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, LAST * ROW);
          await page.locator(`input[aria-label="Row ${LAST}"]`).click();
          await page.keyboard.press('Tab');
          assert.equal(await focused(page), 'after');
          await page.keyboard.press('Shift+Tab');
          assert.equal(await focused(page), `Row ${LAST}`);
          assert.equal(await page.locator('[data-bake-virtual] [inert], [data-bake-virtual][inert]').count(), 0);
        } finally {
          await page.close();
        }
      });

      test.concurrent('no row moves in the document when the list scrolls back to its first row', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, Y);
          await page.evaluate(() => {
            const observer = new MutationObserver(() => {});
            observer.observe(document.querySelector('[data-bake-virtual]')!, { childList: true });
            (globalThis as any).moves = () => observer.takeRecords().length;
          });
          // Through a place where the slots are turned round and the first row is mounted.
          for (const y of [10 * ROW, 5 * ROW, 0]) await scrollTo(page, y);
          assert.equal(await page.evaluate(() => (globalThis as any).moves()), 0);
          await page.locator('input[aria-label="Row 0"]').click();
          for (let row = 1; row < 14; row++) {
            await page.keyboard.press('Tab');
            assert.equal(await focused(page), `Row ${row}`);
          }
        } finally {
          await page.close();
        }
      });

      // These hold today. The repair must not break them.
      test.concurrent('a row that stays on the screen keeps its element, focus and text', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, Y);
          // Row 42 is after the break of the slots. The Modal's list is too short to show it.
          const name = kind === 'modal' ? 'Row 36' : 'Row 42';
          const field = page.locator(`input[aria-label="${name}"]`);
          await field.click();
          await page.keyboard.type('hello');
          await field.evaluate((node) => ((node as any).mark = 'same'));
          for (const y of [Y + ROW, Y + 5 * ROW, Y + ROW]) {
            await scrollTo(page, y);
            assert.equal(await focused(page), name);
            assert.deepEqual(await field.evaluate((node: any) => [node.mark, node.value]), ['same', 'hello']);
          }
        } finally {
          await page.close();
        }
      });

      test.concurrent('no row moves in the document while the list scrolls', async () => {
        const page = await open(renderer, kind);
        try {
          await scrollTo(page, Y);
          const moves = await page.evaluate(async () => {
            const list = document.querySelector<HTMLElement>('[data-bake-virtual]')!;
            const port = getComputedStyle(list).overflowY === 'auto' ? list : document.scrollingElement!;
            const observer = new MutationObserver(() => {});
            observer.observe(list, { childList: true });
            for (let i = 0; i < 30; i++) {
              port.scrollTop += 48;
              await new Promise(requestAnimationFrame);
            }
            return observer.takeRecords().length;
          });
          assert.equal(moves, 0);
        } finally {
          await page.close();
        }
      });
    });
  }
}
