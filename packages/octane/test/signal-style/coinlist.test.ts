import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'vitest';
import { render } from '../../../testing-octane/src/index.js';
import { STYLE_KEY } from '../../../core/src/signal/style-keys.js';
import { buildViews } from './build.ts';
import { COINS, withCoinList } from './coinlist.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../../../../tests/e2e/package.json'))('playwright');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const UP = '#16a34a';
const DOWN = '#dc2626';
const price = (flash: number) => (flash > 0 ? UP : flash < 0 ? DOWN : '#000000');

test('coinlist-octane on native: avatar, price and badge have their colours and follow the quotes', async () => {
  const code = await withCoinList('native', '', (entry) =>
    buildViews({ target: 'ios', dev: false, entry, coins: COINS }),
  );
  const app = await import(/* @vite-ignore */ 'data:text/javascript,' + encodeURIComponent(code));
  const { host, unmount }: any = render(app.App, { platform: 'ios' });
  const rows = () => {
    const all: any[] = [];
    const walk = (node: any) => {
      all.push(node);
      node.children?.forEach(walk);
    };
    walk(host._root);
    const read = (node: any, name: string) => node.styles?.get((STYLE_KEY as any)[name])?.value;
    const hex = (value: any) =>
      value === undefined ? undefined : '#' + ((value >>> 0) & 0xffffff).toString(16).padStart(6, '0');
    const sized = (width: number, height: number, name: string) =>
      all
        .filter((node) => read(node, 'width') === width && read(node, 'height') === height)
        .map((node) => hex(read(node, name)));
    return {
      avatars: sized(32, 32, 'backgroundColor'),
      prices: sized(104, 20, 'color'),
      badges: sized(68, 18, 'backgroundColor'),
    };
  };
  try {
    await wait(0);
    assert.deepEqual(rows(), { avatars: ['#123456', '#654321'], prices: [price(0), price(0)], badges: [UP, DOWN] });
    app.COINS[0].change24h = -50;
    await wait(150);
    assert.notEqual(app.COINS[0].flash, 0, 'the quotes ticked');
    const now = rows();
    assert.deepEqual(
      now.prices,
      app.COINS.map((coin: any) => price(coin.flash)),
    );
    assert.deepEqual(now.badges, [DOWN, DOWN]);
  } finally {
    unmount();
  }
});

test('coinlist-octane on the web: avatar, price and badge have their colours and follow the quotes', async () => {
  const extra = `import { createRoot, flushSync } from 'octane';
globalThis.coins = COINS;
const mount = (view, props) => flushSync(() => createRoot(document.body.appendChild(document.createElement('div'))).render(view, props));
mount(App, {});
// The web List has no signal slots: it renders the plain CoinRow. This is the row the native List recycles.
mount(CoinSlot, { initialIndex: 0, register: () => () => {} });`;
  const code = await withCoinList('web', extra, (entry) =>
    buildViews({ target: 'web', dev: false, entry, coins: COINS }),
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ type: 'module', content: code });
    await page.waitForFunction(() => (globalThis as any).coins, null, { timeout: 5000 });
    const rows = () =>
      page.evaluate(() => {
        const hex = (color: string) =>
          '#' +
          color
            .match(/\d+/g)!
            .map((part) => Number(part).toString(16).padStart(2, '0'))
            .join('');
        const sized = (width: string, height: string, name: 'color' | 'backgroundColor') =>
          [...document.querySelectorAll<HTMLElement>('[style]')]
            .filter((element) => element.style.width === width && element.style.height === height)
            .map((element) => hex(getComputedStyle(element)[name]));
        return {
          avatars: sized('32px', '32px', 'backgroundColor'),
          prices: sized('104px', '20px', 'color'),
          badges: sized('68px', '18px', 'backgroundColor'),
          flash: (globalThis as any).coins.map((coin: any) => coin.flash),
        };
      });
    const first = await rows();
    assert.deepEqual(first.avatars, ['#123456', '#654321', '#123456']);
    assert.deepEqual(first.badges, [UP, DOWN, UP]);
    await page.evaluate(() => ((globalThis as any).coins[0].change24h = -50));
    await page.waitForTimeout(150);
    const now = await rows();
    assert.notEqual(now.flash[0], 0, 'the quotes ticked');
    assert.equal(now.prices[2], price(now.flash[0]));
    assert.equal(now.badges[2], DOWN);
  } finally {
    await browser.close();
  }
});
