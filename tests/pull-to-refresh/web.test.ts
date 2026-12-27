// Pull to refresh in Chromium with real touches: React and Octane, in a root that is offset and smaller than the window.
// The rules of a pull are in docs/design/pull-to-refresh/cases.json, and packages/core/src/web-refresh.test.ts runs them.
// This file has what only a browser knows: the place of the spinner, the press, the scroll, and when a commit is there.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, test } from 'vitest';
import { bundle } from '../style-order/bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

// `p.answer` names what the handler does.
const SCREEN = `
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState(['a', 'b', 'c']);
  Object.assign(globalThis, { setBusy, setRows });
  const onRefresh = p.answer === undefined ? undefined : () => {
    log('refresh');
    if (p.answer === 'true' || p.answer === 'both') setBusy(true);
    if (p.answer === 'both') setBusy(false);
    if (p.answer === 'soon') Promise.resolve().then(() => setBusy(true));
    if (p.answer === 'late') setTimeout(() => setBusy(true), 100);
  };`;
const content = (
  rows: string,
) => `<ScrollView testID="scroller" aria-label={p.label} style={p.style} contentContainerStyle={p.content} refreshing={busy} onRefresh={onRefresh}>
    ${rows}
    <Pressable testID="row" style={{ height: 60, flexShrink: 0 }} onPress={() => log('press')} onLongPress={() => log('long press')}
      delayLongPress={200}><Text>Row</Text></Pressable>
    <View testID="open" style={{ height: 60, flexShrink: 0 }} onPointerMove={() => log('move')} onPointerUp={() => log('up')}
      onPointerCancel={() => log('cancel')}/>
    <ScrollView testID="side" horizontal style={{ height: 60, flexGrow: 0, flexShrink: 0 }}><View style={{ width: 900, flexShrink: 0 }}/></ScrollView>
    <ScrollView testID="inner" style={{ height: 100, flexGrow: 0, flexShrink: 0 }}><View style={{ height: 300, flexShrink: 0 }}/></ScrollView>
    <View testID="rest" style={{ height: p.rest ?? 900, flexShrink: 0 }}/>
  </ScrollView>`;
const ITEM = 'className="item" testID={id} style={{ height: 20, flexShrink: 0 }}';
const LOG = 'const log = (name) => globalThis.log.push(name);';
const CLIENT = {
  react: `import { useState } from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { Pressable, ScrollView, Text, View } from '@bake-native/react'; ${LOG}
const App = (p) => { ${SCREEN} return ${content(`{rows.map((id) => <View key={id} ${ITEM}/>)}`)}; };
globalThis.mount = (box, props) => { const root = createRoot(box); flushSync(() => root.render(<App {...props}/>)); return () => root.unmount(); };`,
  octane: `import { createRoot, flushSync, useState } from 'octane';
import { Pressable, ScrollView, Text, View } from '@bake-native/octane'; ${LOG}
function App(p) @{ ${SCREEN} ${content(`@for (const id of rows; key id) { <View ${ITEM}/> }`)} }
globalThis.mount = (box, props) => { const root = createRoot(box); flushSync(() => root.render(App, props)); return () => root.unmount(); };`,
};

// The page scrolls too, so a touch that the scroller leaves alone moves it. The bar stands over the root, as an app's does.
const ROOT = { left: 40, top: 200, width: 300, height: 400 };
// `bundle` leaves the CSS of the packages out.
const pageHtml = (
  name: string,
) => `<!doctype html><style>${readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8')}</style><style>
  body { margin: 0; height: 3000px }
  .item:first-child { margin-top: 7px }
  .item + .item { margin-top: 3px }
  [data-testid=scroller] > :not(:last-child) { border-bottom: 1px solid }
  #bar { position: absolute; left: 40px; top: 150px; width: 300px; height: 50px; background: navy }
  #box { position: absolute; left: ${ROOT.left}px; top: ${ROOT.top}px; width: ${ROOT.width}px; height: ${ROOT.height}px; display: flex; flex-direction: column }
</style><div id="bar"></div><div id="box"></div>`;
const PAGE_AT = 50;

let browser: any;
beforeAll(async () => void (browser = await chromium.launch()));
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  describe(name, () => {
    let client: string;
    let page: any;
    let cdp: any;
    const errors: string[] = [];
    beforeAll(async () => {
      client = await bundle(name, CLIENT[name], {});
    });
    // A page of its own for each test: a finger that is still down, or a scroll that still runs, stays with its test.
    beforeEach(async () => {
      errors.length = 0;
      const context = await browser.newContext({ hasTouch: true, viewport: { width: 400, height: 800 } });
      page = await context.newPage();
      page.on('pageerror', (error: any) => errors.push(String(error).slice(0, 600)));
      cdp = await context.newCDPSession(page);
    });
    afterEach(() => page.context().close());

    async function show(props: object) {
      await page.setContent(pageHtml(name));
      await page.evaluate(() => delete (globalThis as any).mount);
      await page.addScriptTag({ type: 'module', content: client });
      await page.waitForFunction(() => (globalThis as any).mount);
      await page.evaluate(
        ([props, at]: any[]) => {
          const g = globalThis as any;
          g.log = [];
          g.unmount = g.mount(document.getElementById('box'), { style: { height: 400 }, ...props });
          window.scrollTo(0, at);
          // Runs after the scroller's own listener, in the same event.
          g.afterRelease = null;
          window.addEventListener('touchend', () => (g.afterRelease = g.spinner()));
          g.spinner = () => {
            const box = document.querySelector('[data-testid=scroller]')!;
            const place = box.shadowRoot && [...box.shadowRoot.children].find((child) => child.localName === 'div');
            if (!place) return null;
            const ring = place.firstElementChild!.getBoundingClientRect();
            const area = box.getBoundingClientRect();
            return {
              // Of the holder: the box around a ring that turns changes its size.
              top: Math.round(place.getBoundingClientRect().top - area.top),
              middle: Math.round(ring.left + ring.width / 2 - area.left),
              role: place.getAttribute('role'),
              color: getComputedStyle(place.firstElementChild!).borderTopColor,
              busy: place.getAttribute('aria-busy'),
              hidden: place.getAttribute('aria-hidden'),
              label: place.getAttribute('aria-label'),
            };
          };
        },
        [props, PAGE_AT],
      );
    }
    const spinner = () => page.evaluate(() => (globalThis as any).spinner());
    const afterRelease = () => page.evaluate(() => (globalThis as any).afterRelease);
    const log = () => page.evaluate(() => (globalThis as any).log.splice(0).join(', '));
    const pageAt = () => page.evaluate(() => window.scrollY);
    const topOf = (id: string) =>
      page.evaluate((id: string) => document.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect().top, id);
    const setBusy = (value: boolean) => page.evaluate((value: boolean) => (globalThis as any).setBusy(value), value);
    const frame = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));

    const touch = (type: string, ...touchPoints: { x: number; y: number; id?: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    /** A finger goes down in the middle of `id` and moves by `x`, `y` in ten steps. It stays down. */
    async function drag(id: string, x: number, y: number) {
      const at = await page.getByTestId(id).boundingBox();
      const from = { x: at.x + Math.min(at.width, ROOT.width) / 2, y: at.y + Math.min(at.height, 60) / 2 };
      await touch('touchStart', from);
      for (let step = 1; step <= 10; step++) {
        await touch('touchMove', { x: from.x + (x * step) / 10, y: from.y + (y * step) / 10 });
        await frame();
      }
      return from;
    }
    const letGo = async () => {
      await touch('touchEnd');
      await frame();
    };

    test('without onRefresh the touch is the browser’s: the page scrolls', async () => {
      await show({});
      await drag('row', 0, 200);
      assert.equal(await spinner(), null);
      await letGo();
      assert.ok((await pageAt()) < PAGE_AT, 'the page followed the finger, so the other tests can see a scroll');
      assert.equal(
        await page.getByTestId('scroller').evaluate((box: HTMLElement) => getComputedStyle(box).overscrollBehaviorY),
        'auto',
      );
    });

    test('a pull shows the spinner under the bar, moves nothing else and presses nothing', async () => {
      await show({ answer: 'true', label: 'Messages' });
      const row = await topOf('row');
      await drag('row', 0, 200);
      const during = await spinner();
      assert.equal(during.middle, ROOT.width / 2);
      assert.ok(during.top >= 0 && during.top < 100, `inside the box at its top: ${during.top}`);
      assert.equal(during.hidden, 'true');
      assert.equal(await topOf('row'), row);
      await letGo();
      const loads = await spinner();
      assert.ok(loads.top >= 0 && loads.top < 60, `it stays at the top: ${loads.top}`);
      assert.deepEqual([loads.role, loads.busy, loads.hidden, loads.label], ['progressbar', 'true', null, 'Messages']);
      assert.equal(await topOf('row'), row);
      assert.equal(await pageAt(), PAGE_AT);
      // Longer than the long press of the row.
      await page.waitForTimeout(400);
      assert.equal(await log(), 'refresh');
      await setBusy(false);
      await frame();
      assert.equal(await spinner(), null);
      assert.deepEqual(errors, []);
    });

    test('a finger that rests in the middle of a pull is no long press', async () => {
      await show({ answer: 'true' });
      await drag('row', 0, 60);
      assert.ok(await spinner(), 'it is a pull');
      await page.waitForTimeout(400);
      await letGo();
      assert.equal(await log(), '');
      assert.equal(await spinner(), null);
    });

    test('after the pull began, what is under the finger hears nothing more of it', async () => {
      await show({ answer: 'true' });
      await page.getByTestId('open').tap();
      assert.match(await log(), /up$/, 'a tap opens it');
      await drag('open', 0, 200);
      await letGo();
      assert.match(await log(), /^(move, )*cancel, refresh$/);
      await setBusy(false);
      // The next touch is a new one.
      await page.getByTestId('open').tap();
      assert.match(await log(), /up$/);
      // The same page also has a row with a long press.
      await drag('row', 0, 200);
      await page.waitForTimeout(400);
      await letGo();
      assert.equal(await log(), 'refresh');
    });

    test('a capture handler above the scroller hears no more of it either, and the finger leaves once', async () => {
      await show({ answer: 'true' });
      await page.evaluate(() => {
        const { log } = globalThis as any;
        // React has its own capture listeners here, above every scroller.
        for (const type of ['pointermove', 'pointerup', 'pointercancel'])
          document.getElementById('box')!.addEventListener(type, () => log.push(`root ${type}`), true);
        document
          .querySelector('[data-testid=rest]')!
          .addEventListener('pointerleave', () => log.push('leave'));
      });
      await page.getByTestId('rest').tap({ position: { x: 20, y: 20 } });
      assert.match(await log(), /root pointerup, leave$/, 'a tap is heard');
      await drag('rest', 0, 200);
      await letGo();
      assert.match(await log(), /^(root pointermove, )*root pointercancel, (refresh, leave|leave, refresh)$/);
    });

    test('the spinner has the color of its scroller', async () => {
      const color = async () => (await spinner()).color;
      const around = (value: string) =>
        page.evaluate((value: string) => (document.getElementById('box')!.style.color = value), value);
      await show({ answer: 'true', style: { height: 400, color: 'rgb(1, 2, 3)' } });
      await drag('row', 0, 200);
      assert.equal(await color(), 'rgb(1, 2, 3)');
      await letGo();
      await show({ answer: 'true' });
      await around('rgb(4, 5, 6)');
      await drag('row', 0, 200);
      assert.equal(await color(), 'rgb(4, 5, 6)', 'inherited');
      await around('rgb(7, 8, 9)');
      assert.equal(await color(), 'rgb(7, 8, 9)', 'it changes during a pull');
      await letGo();
      await around('rgb(10, 11, 12)');
      assert.equal(await color(), 'rgb(10, 11, 12)', 'it changes during loading');
    });

    test('a tap on the row still presses it', async () => {
      await show({ answer: 'true' });
      await page.getByTestId('row').tap();
      assert.equal(await log(), 'press');
      assert.equal(await spinner(), null);
    });

    test('an answer in the same event is there when the event ends', async () => {
      for (const [answer, loads] of [
        ['true', true],
        ['none', false],
        ['both', false],
        ['soon', true],
        ['late', false],
      ] as const) {
        await show({ answer });
        await drag('row', 0, 200);
        await letGo();
        assert.equal((await afterRelease())?.role ?? null, loads ? 'progressbar' : null, answer);
        assert.equal(await log(), 'refresh', answer);
        assert.equal((await spinner())?.role ?? null, loads ? 'progressbar' : null, answer);
        if (answer !== 'late') continue;
        await page.waitForFunction(() => (globalThis as any).spinner()?.role === 'progressbar', null, {
          timeout: 5000,
        });
      }
    });

    test('a pull that begins on a horizontal ScrollView refreshes', async () => {
      await show({ answer: 'none' });
      await drag('side', 0, 200);
      await letGo();
      assert.equal(await log(), 'refresh');
    });

    test('a scroller that is not at its top scrolls, also when it arrives there', async () => {
      await show({ answer: 'none' });
      await page.getByTestId('scroller').evaluate((box: HTMLElement) => (box.scrollTop = 80));
      await drag('rest', 0, 300);
      assert.equal(await spinner(), null);
      await letGo();
      assert.equal(await page.getByTestId('scroller').evaluate((box: HTMLElement) => box.scrollTop), 0);
      assert.equal(await log(), '');
      assert.equal(await pageAt(), PAGE_AT, 'the page does not go on with it');
    });

    test('an inner scroller below its top keeps the touch, at its top the outer one gets it', async () => {
      for (const [at, expected] of [
        [40, ''],
        [0, 'refresh'],
      ] as const) {
        await show({ answer: 'none' });
        await page.getByTestId('inner').evaluate((box: HTMLElement, at: number) => (box.scrollTop = at), at);
        await drag('inner', 0, 200);
        await letGo();
        assert.equal(await log(), expected);
      }
    });

    test('a second finger ends the pull', async () => {
      await show({ answer: 'true' });
      const from = await drag('row', 0, 200);
      await touch('touchStart', { x: from.x, y: from.y + 200, id: 0 }, { x: from.x + 40, y: from.y, id: 1 });
      await frame();
      assert.equal(await spinner(), null);
      await letGo();
      assert.equal(await log(), '');
    });

    test('the spinner is at the top that the reader sees, with little content, padding, a gap or a reversed column', async () => {
      const looks = {
        'little content': { rest: 10 },
        'a gap': { style: { height: 400, gap: 20 } },
        'a gap that a block does not have': { style: { height: 400, display: 'block', gap: 20 } },
        'padding of the content': { content: { paddingTop: 30, gap: 10 } },
        'a reversed column': { style: { height: 400, flexDirection: 'column-reverse' } },
      };
      for (const [look, props] of Object.entries(looks)) {
        await show({ answer: 'true', ...props });
        if (look === 'a reversed column')
          await page.getByTestId('scroller').evaluate((box: HTMLElement) => (box.scrollTop = -box.scrollHeight));
        const id = look === 'a reversed column' ? 'rest' : 'row';
        const before = await topOf(id);
        await drag(id, 0, 200);
        const during = await spinner();
        assert.ok(during && during.top >= 0 && during.top < 100, `${look}: ${during?.top}`);
        assert.equal(await topOf(id), before, `${look}: the content stays`);
        await letGo();
        const loads = await spinner();
        assert.ok(loads && loads.top >= 0 && loads.top < 60, `${look}: ${loads?.top}`);
        assert.equal(await log(), 'refresh', look);
      }
    });

    test('a safe area moves the spinner only where it covers the box', async () => {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 180 } });
      try {
        // The box begins 150 px below the top of the window, so 30 px of it are covered.
        await show({ answer: 'true' });
        await drag('row', 0, 200);
        await letGo();
        const covered = (await spinner()).top;
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 100 } });
        await show({ answer: 'true' });
        await drag('row', 0, 200);
        await letGo();
        assert.equal(covered - (await spinner()).top, 30);
      } finally {
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
      }
    });

    test('the renderer changes, moves and removes its first rows while the spinner is there', async () => {
      const box = page.getByTestId('scroller');
      const items = () =>
        page.evaluate(() => {
          const tops = [...document.querySelectorAll('.item')].map((item) => item.getBoundingClientRect().top);
          if (tops.some((top, n) => n > 0 && top <= tops[n - 1])) throw new Error('not in their order: ' + tops);
          return [...document.querySelectorAll('.item')].map((item) => (item as HTMLElement).dataset.testid).join('');
        });
      for (const loading of [false, true]) {
        await show({ answer: 'true' });
        await drag('row', 0, 200);
        if (loading) await letGo();
        for (const rows of ['zabc', 'abc', 'cab', 'b', '', 'xyz']) {
          await page.evaluate((rows: string) => (globalThis as any).setRows([...rows]), rows);
          await frame();
          assert.equal(await items(), rows);
          assert.ok(await spinner(), 'the spinner is still there');
          assert.equal(
            await box.evaluate((box: HTMLElement) => (box.firstElementChild as HTMLElement).dataset.testid),
            rows[0] ?? 'row',
          );
        }
        await page.evaluate(() => (globalThis as any).unmount());
        if (!loading) await letGo();
        assert.equal(await page.evaluate(() => document.getElementById('box')!.childElementCount), 0);
        assert.deepEqual(errors, []);
      }
    });

    test('the app’s :first-child, + and :last-child rules see no change during a pull', async () => {
      await show({ answer: 'true' });
      const look = () =>
        page.getByTestId('scroller').evaluate((box: HTMLElement) =>
          [...box.children].map((child) => {
            const { marginTop, borderBottomWidth } = getComputedStyle(child);
            return [child.getBoundingClientRect().top, marginTop, borderBottomWidth].join(' ');
          }),
        );
      const before = await look();
      assert.match(before[0], / 7px 1px$/, 'the rules apply');
      await drag('row', 0, 200);
      assert.deepEqual(await look(), before);
      await letGo();
      assert.deepEqual(await look(), before);
    });

    test('nothing is left when the screen goes away during loading', async () => {
      await show({ answer: 'true' });
      await drag('row', 0, 200);
      await letGo();
      await page.evaluate(() => (globalThis as any).unmount());
      assert.equal(await page.evaluate(() => document.getElementById('box')!.childElementCount), 0);
      assert.deepEqual(errors, []);
    });
  });
}
