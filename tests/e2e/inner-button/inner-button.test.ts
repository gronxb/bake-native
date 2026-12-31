// pnpm exec vitest run tests/e2e/inner-button/inner-button.test.ts
//
// The element of a Pressable inside another one on the web, next to a real <button> in the same place.
// Chromium is the reference: whatever a <button> does there, the element does too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, test } from 'vitest';

const repo = join(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8');
const script = read('packages/core/src/inner-button.js').replaceAll('export ', '');
const css = ['core/src/controls.css', 'react/src/primitives.css'].map((path) => read('packages/' + path)).join('\n');
const TAGS = ['button', 'bakenative-button'] as const;

let browser: Browser;
beforeAll(async () => void (browser = await chromium.launch()));
afterAll(() => browser.close());

/** Runs `check` on the page with a <button> and with the element as the inner button, and compares. */
async function same(check: (page: Page) => Promise<unknown>, inner = '', between = '') {
  const results: unknown[] = [];
  for (const tag of TAGS) {
    const page = await browser.newPage({ hasTouch: true });
    await page.setContent(`<style>${css}</style><form id="form"></form>`);
    // Two copies of the package.
    await page.addScriptTag({ content: `{${script};defineInnerButton()}{${script};defineInnerButton()}` });
    await page.evaluate(
      ([tag, inner, between]) => {
        const log: string[] = ((globalThis as any).log = []);
        const outer = document.createElement('button');
        Object.assign(outer, { id: 'outer', type: 'button', className: 'bake-pressable' });
        const place = document.createElement('div');
        place.className = 'bake-view';
        place.style.cssText = between!;
        const button = document.createElement(tag!);
        Object.assign(button, { id: 'inner', className: 'bake-pressable', textContent: 'Menu item' });
        if (tag === 'button') button.setAttribute('type', 'button');
        else button.setAttribute('role', 'button');
        if (inner === 'disabled') {
          button.setAttribute('disabled', '');
          button.setAttribute('aria-disabled', 'true');
        } else if (tag !== 'button') button.tabIndex = 0;
        place.append(button);
        outer.append('Row', place);
        const form = document.getElementById('form')!;
        form.append(outer);
        for (const target of [button, outer]) target.addEventListener('click', () => log.push(target.id));
        for (const type of ['submit', 'reset']) form.addEventListener(type, () => log.push(type));
      },
      [tag, inner, between],
    );
    results.push(await check(page));
    await page.close();
  }
  assert.deepEqual(results[1], results[0]);
  return results[0];
}

const log = (page: Page) => page.evaluate(() => (globalThis as any).log.splice(0).join(' '));

test('looks the same, also below a view with text styles of its own', async () => {
  const text = 'letter-spacing: 3px; word-spacing: 5px; text-transform: uppercase; text-indent: 9px; cursor: pointer';
  for (const inner of ['', 'disabled'])
    for (const between of ['', text + '; text-shadow: 1px 1px red; font: italic 21px serif; color: teal'])
      await same(
        (page) =>
          page.evaluate(() => {
            const button = document.getElementById('inner')!;
            button.focus();
            const style = getComputedStyle(button);
            return Object.fromEntries([...style].map((name) => [name, style.getPropertyValue(name)]));
          }),
        inner,
        between,
      );
});

test('takes a click, a tap, Enter and Space, and the one around it hears each', async () => {
  const seen = await same(async (page) => {
    const steps: Record<string, string> = {};
    await page.click('#inner');
    steps.click = await log(page);
    await page.tap('#inner');
    steps.tap = await log(page);
    await page.focus('#inner');
    await page.keyboard.down('Enter');
    steps['Enter down'] = await log(page);
    await page.keyboard.up('Enter');
    steps['Enter up'] = await log(page);
    for (let i = 0; i < 3; i++) await page.keyboard.down('Space');
    steps['Space down, held'] = await log(page);
    await page.keyboard.up('Space');
    steps['Space up'] = await log(page);
    await page.keyboard.press('a');
    steps['another key'] = await log(page);
    // Space goes down here and comes up on another element.
    await page.keyboard.down('Space');
    await page.focus('#outer');
    await page.focus('#inner');
    await page.keyboard.up('Space');
    steps['Space after the focus left'] = await log(page);
    return steps;
  });
  assert.deepEqual(seen, {
    click: 'inner outer',
    tap: 'inner outer',
    'Enter down': 'inner outer',
    'Enter up': '',
    'Space down, held': '',
    'Space up': 'inner outer',
    'another key': '',
    'Space after the focus left': '',
  });
});

test('hears no key that a handler prevented, and does not scroll the page', async () => {
  await same(async (page) => {
    await page.evaluate(() => {
      document.body.style.height = '5000px';
      document.getElementById('inner')!.focus();
    });
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const scrolled = await page.evaluate(() => scrollY);
    await log(page);
    // On the window, as late as a handler can be.
    await page.evaluate(() => addEventListener('keydown', (event) => event.preventDefault()));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    return [scrolled, await log(page)];
  });
});

test('disabled takes nothing, keeps it from the one around it and matches :disabled', async () => {
  const seen = await same(async (page) => {
    const box = (await page.locator('#inner').boundingBox())!;
    await page.mouse.click(box.x + 5, box.y + 5);
    await page.touchscreen.tap(box.x + 5, box.y + 5);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => [
      document.getElementById('inner')!.matches(':disabled'),
      document.activeElement!.id,
    ]);
    return [await log(page), ...state];
  }, 'disabled');
  assert.deepEqual((seen as unknown[]).slice(0, 2), ['', true]);
});

test('is a button for assistive technology and no part of the form data', async () => {
  await same(async (page) => {
    await page.click('#inner');
    return [
      await page.locator('#form').ariaSnapshot(),
      await page.evaluate(() => {
        const form = document.getElementById('form') as HTMLFormElement;
        return [[...new FormData(form)].length, form.checkValidity()];
      }),
      await log(page),
    ];
  });
});
