// A Pressable with accessible={false} on the web, in Chromium: a field in it is reached by its role and name, Tab goes
// to it first, and a click on the box still presses it. A <button role="none"> stays a button in Chromium.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from '../style-order/bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
const read = (path: string) => readFileSync(join(import.meta.dirname, '../../packages', path), 'utf8');

const SCREEN = `<Pressable testID="box" {...p.box} onLayout={onLayout} onPress={() => globalThis.log.push('box')}>
    <Text>Name</Text><TextInput aria-label="Display name" />
    <Pressable testID="inner" onPress={(event) => { globalThis.log.push('inner'); event.stopPropagation(); }}><Text>Clear</Text></Pressable>
  </Pressable>`;
const SHARED = `const roots = new WeakMap();
const rootOf = (to) => roots.get(to) ?? (roots.set(to, createRoot(to)), roots.get(to));
const onLayout = (event) => globalThis.widths.push(event.nativeEvent.layout.width);`;
const SOURCES = {
  react: `import { Pressable, Text, TextInput } from '@bake-native/react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
${SHARED}
globalThis.mount = (to, props) => flushSync(() => rootOf(to).render(((p) => ${SCREEN})(props)));`,
  octane: `import { Pressable, Text, TextInput } from '@bake-native/octane'; import { createRoot, flushSync } from 'octane';
${SHARED}
function App(p) @{ ${SCREEN} }
globalThis.mount = (to, props) => flushSync(() => rootOf(to).render(App, props));`,
};

let browser: any;
beforeAll(async () => void (browser = await chromium.launch()));
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  describe(name, () => {
    let page: any;
    let code: string;
    beforeAll(async () => {
      code = await bundle(name, SOURCES[name], { dev: true });
      page = await browser.newPage();
    });

    /** Shows the screen with the props `box` on the outer Pressable. */
    async function show(box: object) {
      const css = read('core/src/controls.css') + read(name + '/src/primitives.css');
      await page.setContent(`<style>${css}</style><main></main>`);
      await page.addScriptTag({ type: 'module', content: code });
      await page.waitForFunction(() => (globalThis as any).mount);
      await page.evaluate((box: object) => {
        (globalThis as any).log = [];
        (globalThis as any).widths = [];
      }, box);
      await update(box);
    }
    const update = (box: object) =>
      page.evaluate((box: object) => (globalThis as any).mount(document.querySelector('main'), { box }), box);
    const log = () => page.evaluate(() => (globalThis as any).log.splice(0).join(', '));
    /** The element with focus after one press of Tab from the start of the page. */
    async function firstStop() {
      await page.keyboard.press('Tab');
      return page.evaluate(
        () => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.localName,
      );
    }

    for (const box of [{ accessible: false }, { role: 'none' }, { accessible: false, 'aria-label': 'Box' }]) {
      test(`${JSON.stringify(box)} leaves its children in the tree and is no Tab stop`, async () => {
        await show(box);
        const tree = await page.locator('main').ariaSnapshot();
        assert.match(tree, /^\s*- text: Name$/m, tree);
        assert.match(tree, /^\s*- textbox "Display name"$/m, tree);
        assert.match(tree, /^\s*- button "Clear"$/m, tree);
        assert.doesNotMatch(tree, /button "Name/);
        // Playwright's tree is its own: ask Chromium too.
        const session = await page.context().newCDPSession(page);
        const { nodes } = await session.send('Accessibility.getFullAXTree');
        const buttons = nodes.filter((node: any) => !node.ignored && node.role?.value === 'button');
        assert.deepEqual(
          buttons.map((node: any) => node.name?.value),
          ['Clear'],
        );
        assert.equal(await firstStop(), 'Display name');
      });
    }

    test('a click on the box presses it, one on a button in it only that, and disabled it does nothing', async () => {
      await show({ accessible: false });
      await page.getByText('Name').click();
      assert.equal(await log(), 'box');
      // As a <div> with a click listener, it takes no focus from the mouse.
      assert.equal(await page.evaluate(() => document.activeElement!.localName), 'body');
      await page.getByTestId('inner').click();
      assert.equal(await log(), 'inner');
      await show({ accessible: false, disabled: true });
      await page.getByText('Name').click({ force: true });
      assert.equal(await log(), '');
    });

    /** Everything a user or an app notices of the box. */
    async function observed() {
      const html = await page.evaluate(() => document.querySelector('main')!.innerHTML);
      const tree = await page.locator('main').ariaSnapshot();
      await page.getByText('Name').click();
      const pressed = await log();
      await page.evaluate(() => {
        (globalThis as any).widths.length = 0;
        document.querySelector<HTMLElement>('[data-testid=box]')!.style.width = '333px';
      });
      await page.waitForFunction(() => (globalThis as any).widths.length, null, { timeout: 2000 }).catch(() => {});
      const widths = await page.evaluate(() => (globalThis as any).widths);
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      return { html, tree, pressed, widths };
    }

    test('accessible that changes at run time gives what a fresh mount gives', async () => {
      const off = { accessible: false };
      const on = { accessible: true };
      for (const path of [
        [off, on],
        [on, off],
        [off, on, off],
      ]) {
        await show(path.at(-1)!);
        const fresh = await observed();
        assert.deepEqual(fresh.widths, [333]);
        await show(path[0]);
        for (const box of path.slice(1)) await update(box);
        assert.deepEqual(await observed(), fresh, JSON.stringify(path));
      }
    });

    test('a written role wins, and a Pressable stays a <button> otherwise', async () => {
      const tag = () => page.evaluate(() => document.querySelector('[data-testid=box]')!.localName);
      for (const box of [{}, { accessible: true }, { accessible: false, role: 'link' }]) {
        await show(box);
        assert.equal(await tag(), 'button');
      }
    });
  });
}
