// An open <Modal> or <Overlay> is above the whole page, whatever the styles of the elements around it (#892),
// and content that mounts under an open modal cannot be used (#871). In a real browser: Chromium, or the
// engine named in LAYERS_BROWSER. The order and the focus are laws in packages/core/src/overlay.oracle.test.ts.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run layers-web/top-layer.test.ts
import assert from 'node:assert/strict';
import * as playwright from 'playwright';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { createWebDevClientSource } from '../../../packages/cli/src/dev-web-client.ts';
import { type Apps, type Renderer, renderers, serveApps } from './support.ts';

const engine = (process.env.LAYERS_BROWSER ?? 'chromium') as 'chromium' | 'webkit' | 'firefox';
const red = 'position: "absolute", left: 120, width: 60, height: 30, backgroundColor: "#ff0000"';

/** A layer with a blue fill, a button and a field at `y`. */
const layer = (tag: 'Modal' | 'Overlay', id: string, y: number, props = '', children = '') => `
  <${tag} visible={s.${id}} testID="${id}" ${props}>
    <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#0000ff' }} />
    <Pressable testID="in-${id}" onPress={() => { hit('in-${id}'); }} style={{ position: 'absolute', top: ${y}, left: 10, width: 40, height: 20 }}><Text>in</Text></Pressable>
    <TextInput testID="field-${id}" accessibilityLabel="${id}" style={{ position: 'absolute', top: ${y}, left: 60, width: 60, height: 20 }} />
    ${children}
  </${tag}>`;

/** A ScrollView and a List with rows of 20 px, for a layer. */
const scrollers = `
  <ScrollView testID="scroll" style={{ position: 'absolute', top: 200, left: 10, width: 100, height: 100 }}>
    <View style={{ height: 2000, flexShrink: 0 }}><Text>long</Text></View>
  </ScrollView>
  <View testID="rows" style={{ position: 'absolute', top: 200, left: 120, width: 100, height: 100 }}>
    <List data={numbers} itemHeight={20} keyExtractor={(n) => 'n' + n} style={{ height: 100 }}
      renderItem={({ item }) => <Text>{'n' + item}</Text>} />
  </View>`;

const close = (id: string) => `onRequestClose={() => { hit('close-${id}'); }}`;

const app = (renderer: Renderer) => {
  const late = `<Pressable testID="late" onPress={() => { hit('late'); }} style={{ ${red}, top: 230 }}><Text>late</Text></Pressable>`;
  const row = `<View testID={'row-' + props.id}>
    <Text>{props.id}</Text>
    ${layer('Modal', 'moved', 40).replace('{s.moved}', '{props.open}')}
  </View>`;
  const open = `id={id} open={s.moved && id === 'b'}`;
  const rows =
    renderer === 'react'
      ? `{s.rows.map((id) => (<Row key={id} ${open} />))}`
      : `@for (const id of s.rows; key id) { <Row ${open} /> }`;
  const body = `<View testID="page" style={{ flexGrow: 1 }}>
    <Pressable testID="near" onPress={() => { hit('near'); }} style={{ ${red}, top: 130 }}><Text>near</Text></Pressable>
    <View testID="parent" style={{ position: 'absolute', top: 100, left: 60, width: 200, height: 150 }}>
      ${layer('Modal', 'modal', 45, close('modal'), layer('Overlay', 'inside', 80) + layer('Modal', 'nested', 115, close('nested')))}
      ${layer('Overlay', 'overlay', 80)}
      ${layer('Modal', 'high', 115, 'level={1}', layer('Overlay', 'lower', 150) + scrollers)}
    </View>
    <View testID="late-place" style={{ position: 'absolute', left: 280, top: 580, width: 40, height: 40 }} />
    <View testID="list">${rows}</View>
    ${renderer === 'react' ? `{s.late ? ${late} : null}` : `@if (s.late) { ${late} }`}
  </View>`;
  const state = `
  const [s, setS] = useState({ modal: false, inside: false, overlay: false, high: false, lower: false, nested: false, moved: false, late: false, rows: ['a', 'b', 'c', 'd'] });
  useEffect(() => { globalThis.setApp = (next) => setS((now) => ({ ...now, ...next })); }, []);`;
  return `import { List, Modal, Overlay, Pressable, ScrollView, Text, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
const numbers = Array.from({ length: 1000 }, (_, i) => i);
const hit = (id) => { (globalThis.hits ??= []).push(id); };
function Row(props) ${renderer === 'react' ? `{ return (${row}); }` : `@{ ${row} }`}
export function App() ${renderer === 'react' ? `{${state}\n  return (${body});\n}` : `@{${state}\n${body}\n}`}
`;
};

let apps: Apps;
let browser: Browser;

beforeAll(async () => {
  [apps, browser] = await Promise.all([serveApps(app), playwright[engine].launch()]);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  apps?.close();
}, 60_000);

const at = (id: string) => `[data-testid="${id}"]`;
const frames = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
async function set(page: Page, next: Record<string, unknown>) {
  await page.evaluate((state) => (globalThis as any).setApp(state), next);
  await frames(page);
}
const middle = (page: Page, id: string) =>
  page.evaluate((selector) => {
    const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
    return [x + width / 2, y + height / 2] as const;
  }, at(id));
/** What a click in the middle of `id` presses, whatever covers it. */
async function click(page: Page, id: string): Promise<string[]> {
  await page.evaluate(() => void ((globalThis as any).hits = []));
  await page.mouse.click(...(await middle(page, id)));
  return page.evaluate(() => (globalThis as any).hits);
}
/** The colour on the screen in the middle of `id`. */
async function colour(page: Page, id: string) {
  const [x, y] = await middle(page, id);
  const png = await page.screenshot({ clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 } });
  return page.evaluate(
    async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const context = document.createElement('canvas').getContext('2d')!;
      context.drawImage(image, 0, 0);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
}
/** The layer at a point that only the fills of the layers cover. */
const topmost = (page: Page) =>
  page.evaluate(
    () => document.elementFromPoint(300, 600)?.closest('.bake-modal')?.getAttribute('data-testid') ?? 'page',
  );
const takesFocus = (page: Page, id: string) =>
  page.evaluate((selector) => {
    const el = document.querySelector<HTMLElement>(selector)!;
    el.focus();
    return document.activeElement === el;
  }, at(id));

describe.each(renderers)('%s', (renderer) => {
  const layers = (
    name: string,
    run: (page: Page) => Promise<void>,
    before: (page: Page) => Promise<unknown> = async () => {},
  ) =>
    test(name, async () => {
      const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.setDefaultTimeout(5000);
      try {
        await before(page);
        await page.goto(apps.url(renderer));
        await page.waitForFunction(() => (globalThis as any).setApp);
        await run(page);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });

  for (const [name, css] of [
    ['no style', '[data-testid=parent] {}'],
    ['opacity', '[data-testid=parent] { opacity: 0.5 }'],
    ['a transform', '[data-testid=parent] { transform: translateX(0) }'],
    ['a filter', '[data-testid=parent] { filter: blur(0px) }'],
    ['a transform and a clip', '[data-testid=parent] { transform: translateX(0); overflow: hidden }'],
    ['zIndex 1 beside a button with zIndex 2', '[data-testid=parent] { z-index: 1 } [data-testid=late] { z-index: 2 }'],
  ]) {
    for (const id of ['modal', 'overlay']) {
      layers(`the ${id} covers later content when its parent has ${name}`, async (page) => {
        await page.addStyleTag({ content: css });
        await set(page, { [id]: true });
        await set(page, { late: true });
        assert.deepEqual(await click(page, 'late'), [], 'the button under the layer took the click');
        assert.deepEqual(await colour(page, 'late'), [0, 0, 255], 'the fill of the layer');
        assert.deepEqual(await click(page, 'in-' + id), ['in-' + id]);
      });
    }
  }

  layers('a layer of an app in a small clipped part of a page covers the window', async (page) => {
    await page.addStyleTag({
      content: `#root { position: absolute; left: 40px; top: 60px; width: 300px; height: 320px; contain: paint;
        transform: translateX(0); color: rgb(1, 2, 3) }
        #toast { position: fixed; left: 0; top: 0; width: 30px; height: 30px; z-index: 2147483647 }`,
    });
    await page.evaluate(() => document.body.append(Object.assign(document.createElement('p'), { id: 'toast' })));
    for (const id of ['overlay', 'modal']) {
      await set(page, { [id]: true });
      const seen = await page.evaluate((selector) => {
        const el = document.querySelector(selector)!;
        const { x, y, width, height } = el.getBoundingClientRect();
        const { color, borderTopWidth, overflowX } = getComputedStyle(el);
        const covers = [5, 395].map((at) => el.contains(document.elementFromPoint(at, at)));
        return [x, y, width, height, color, borderTopWidth, overflowX, ...covers];
      }, at(id));
      assert.deepEqual(seen, [0, 0, 400, 700, 'rgb(1, 2, 3)', '0px', 'visible', true, true], id);
      assert.deepEqual(await click(page, 'in-' + id), ['in-' + id]);
    }
  });

  layers('a layer is not faded with its parent', async (page) => {
    await page.addStyleTag({ content: '[data-testid=parent] { opacity: 0.5 }' });
    for (const id of ['overlay', 'modal']) {
      await set(page, { [id]: true });
      assert.deepEqual(await colour(page, 'late-place'), [0, 0, 255], id);
    }
  });

  layers('content that mounts under an open modal takes no focus until the modal closes', async (page) => {
    await set(page, { modal: true });
    await set(page, { late: true });
    assert.equal(await takesFocus(page, 'late'), false, 'under the modal');
    // Playwright's roles do not look at `inert`, which is what hides it from a screen reader too.
    const inert = () => page.evaluate((selector) => !!document.querySelector(selector)!.closest('[inert]'), at('late'));
    assert.equal(await inert(), true, 'under the modal');
    await set(page, { modal: false });
    assert.equal(await inert(), false, 'after the modal closed');
    assert.equal(await takesFocus(page, 'late'), true, 'after the modal closed');
    assert.deepEqual(await click(page, 'late'), ['late']);
  });

  layers('layers are ordered by level, then by opening', async (page) => {
    for (const [step, top] of [
      [{ overlay: true }, 'overlay'],
      [{ modal: true }, 'modal'],
      [{ inside: true }, 'inside'],
      [{ high: true }, 'high'],
      [{ lower: true }, 'high'],
      [{ overlay: false }, 'high'],
      [{ overlay: true }, 'high'],
      [{ high: false, lower: false }, 'overlay'],
      [{ modal: false, inside: false }, 'overlay'],
      [{ overlay: false }, 'page'],
      [{ modal: true, inside: true }, 'inside'],
    ] as const) {
      await set(page, step);
      // React cleans up after a closed modal some frames later. Until then what was under it takes no press.
      for (let i = 0; i < 20 && (await topmost(page)) !== top; i++) await frames(page);
      assert.equal(await topmost(page), top, JSON.stringify(step));
    }
  });

  layers('a modal inside another one is above it when both open in one change', async (page) => {
    await set(page, { modal: true, nested: true });
    assert.equal(await topmost(page), 'nested');
    await page.evaluate(() => void ((globalThis as any).hits = []));
    await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(() => (globalThis as any).hits), ['close-nested']);
    assert.equal(await takesFocus(page, 'field-modal'), false, 'the lower modal');
    assert.equal(await takesFocus(page, 'field-nested'), true);
  });

  layers('a layer with a lower level than the modal it is in is under it, and cannot be used', async (page) => {
    await set(page, { high: true, lower: true });
    assert.equal(await topmost(page), 'high');
    assert.deepEqual(await click(page, 'in-lower'), []);
    assert.equal(await takesFocus(page, 'field-lower'), false);
    assert.equal(await takesFocus(page, 'field-high'), true);
    await set(page, { high: false });
  });

  layers('a modal stays open and on top while its row moves in the page', async (page) => {
    await page.addStyleTag({ content: '[data-testid=list] { transform: translateX(0) }' });
    await set(page, { moved: true });
    await set(page, { late: true });
    // In the first order every shortest way moves row b itself.
    for (const rows of [
      ['a', 'c', 'd', 'b'],
      ['b', 'a', 'c', 'd'],
      ['d', 'c', 'b', 'a'],
    ]) {
      await set(page, { rows });
      assert.deepEqual(await click(page, 'late'), [], `the button under the modal took the click: ${rows}`);
      assert.equal(await topmost(page), 'moved', rows.join());
      assert.deepEqual(await click(page, 'in-moved'), ['in-moved'], rows.join());
      for (const id of ['near', 'late']) assert.equal(await takesFocus(page, id), false, `${id} ${rows}`);
    }
  });

  layers('an enter animation and a transition of a layer run once', async (page) => {
    await page.addStyleTag({
      content: `@keyframes enter { from { translate: 0 20px } }
        .bake-modal { animation: enter 400ms; opacity: 1; transition: opacity 400ms }
        @starting-style { .bake-modal { opacity: 0 } }`,
    });
    await page.evaluate(() => {
      const seen: string[] = ((globalThis as any).seen = []);
      for (const type of ['animationstart', 'animationcancel', 'transitionrun', 'transitioncancel'])
        document.addEventListener(type, (e) => seen.push(`${type} ${(e.target as HTMLElement).dataset.testid}`));
    });
    // `overlay` opens under `high`, which goes to the top again.
    await set(page, { high: true });
    await set(page, { overlay: true });
    await page.waitForTimeout(500);
    assert.equal(await topmost(page), 'high');
    assert.deepEqual((await page.evaluate(() => (globalThis as any).seen as string[])).sort(), [
      'animationstart high',
      'animationstart overlay',
      'transitionrun high',
      'transitionrun overlay',
    ]);
  });

  layers('a layer that opens under another one leaves the focus and the selection alone', async (page) => {
    await set(page, { high: true });
    await page.locator(at('field-high')).fill('abc');
    await page.keyboard.press('Shift+ArrowLeft');
    // The field the user is not in asks for the focus when its popover shows, as one from a server's HTML does.
    await page.evaluate((id) => document.querySelector(id)!.setAttribute('autofocus', ''), at('in-high'));
    await page.evaluate(() => {
      const seen: string[] = ((globalThis as any).seen = []);
      for (const type of ['focusin', 'focusout'])
        document.addEventListener(type, (e) => seen.push(`${type} ${(e.target as HTMLElement).dataset.testid}`));
    });
    await set(page, { overlay: true });
    assert.equal(await topmost(page), 'high');
    const field = await page.evaluate(() => {
      const el = document.activeElement as HTMLInputElement;
      return [el.dataset.testid, el.selectionStart, el.selectionEnd, (globalThis as any).seen];
    });
    assert.deepEqual(field, ['field-high', 2, 3, []]);
    assert.ok(await page.locator(at('in-high')).evaluate((el) => el.hasAttribute('autofocus')), 'the app set it');
    await page.keyboard.type('X');
    assert.equal(await page.locator(at('field-high')).inputValue(), 'abX');
  });

  layers('a scrolled ScrollView and List in a layer stay where they are when a lower layer opens', async (page) => {
    await set(page, { high: true });
    // Per scroller: its offset, and what is drawn in its middle.
    const seen = (scrollTo?: number) =>
      page.evaluate(
        ([selectors, offset]) =>
          selectors.map((selector) => {
            const place = document.querySelector(selector)!;
            const box = [place, ...place.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 100)!;
            if (offset !== undefined) box.scrollTop = offset;
            const { x, y, width, height } = place.getBoundingClientRect();
            const drawn = document.elementFromPoint(x + width / 2, y + height / 2)!;
            return [box.scrollTop, place.contains(drawn), drawn.textContent];
          }),
        [['scroll', 'rows'].map(at), scrollTo] as const,
      );
    await seen(735);
    // The list draws the rows there after the scroll event, which WebKit can send some frames later.
    let before = await seen();
    for (let i = 0; i < 60 && before[1]![2] !== 'n39'; i++) {
      await frames(page);
      before = await seen();
    }
    await frames(page);
    assert.deepEqual(
      before.map(([offset, inside]) => [offset, inside]),
      [
        [735, true],
        [735, true],
      ],
    );
    assert.equal(before[1]![2], 'n39');
    await page.evaluate(() => {
      const scrolled: unknown[] = ((globalThis as any).seen = []);
      document.addEventListener('scroll', (e) => scrolled.push((e.target as Element).className), true);
    });
    for (const overlay of [true, false]) {
      await set(page, { overlay });
      assert.equal(await topmost(page), 'high');
      assert.deepEqual(await seen(), before, `overlay ${overlay}`);
    }
    assert.deepEqual(await page.evaluate(() => (globalThis as any).seen), [], 'no scroll event');
  });

  layers('the dev error screen is above every layer, also one that opens later', async (page) => {
    await set(page, { modal: true });
    const content = createWebDevClientSource({ react: false, reactRefreshUrl: '' });
    await page.addScriptTag({ type: 'module', content });
    await page.waitForFunction(() => (globalThis as any).__bakeErrorOverlay);
    await page.evaluate(() => (globalThis as any).__bakeErrorOverlay.show({ kind: 'runtime', title: 'Broken' }));
    const top = () => page.evaluate(() => document.elementFromPoint(300, 600)?.localName);
    assert.equal(await top(), 'bake-error-overlay');
    await set(page, { high: true });
    assert.equal(await top(), 'bake-error-overlay', 'after another layer opened');
    await page.evaluate(() => (globalThis as any).__bakeErrorOverlay.hide());
    assert.equal(await topmost(page), 'high');
  });

  layers(
    'a browser without popovers keeps the layer in its place, and nothing throws',
    async (page) => {
      await set(page, { modal: true });
      await set(page, { inside: true });
      await set(page, { late: true });
      assert.equal(await topmost(page), 'inside');
      assert.deepEqual(await click(page, 'in-inside'), ['in-inside']);
      assert.deepEqual(await click(page, 'late'), []);
      assert.equal(await takesFocus(page, 'late'), false);
      await set(page, { modal: false });
      assert.equal(await topmost(page), 'page');
    },
    (page) =>
      page.addInitScript(() => {
        for (const name of ['popover', 'showPopover', 'hidePopover', 'togglePopover'])
          delete (HTMLElement.prototype as any)[name];
      }),
  );
});
