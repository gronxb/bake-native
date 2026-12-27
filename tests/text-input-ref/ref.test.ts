// The ref of a TextInput on the web, in Chromium: the field element, with its own focus() and blur(), in each renderer.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from '../style-order/bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const SCREEN = `<View>
    <TextInput ref={globalThis.single} aria-label="single" />
    <TextInput ref={globalThis.multi} aria-label="multi" multiline />
    <TextInput ref={globalThis.heard} aria-label="heard" />
  </View>`;
const SHARED = `globalThis.single = { current: null };
globalThis.multi = { current: null };
globalThis.calls = [];
globalThis.heard = (field) => void globalThis.calls.push(field ? field.getAttribute('aria-label') : 'null');`;
const SOURCES = {
  react: `import { TextInput, View } from '@bake-native/react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
${SHARED}
const root = createRoot(document.querySelector('main'));
flushSync(() => root.render(${SCREEN}));
globalThis.leave = () => flushSync(() => root.render(null));
globalThis.shown = true;`,
  octane: `import { TextInput, View } from '@bake-native/octane'; import { createRoot, flushSync } from 'octane';
${SHARED}
function App() @{ ${SCREEN} }
const root = createRoot(document.querySelector('main'));
flushSync(() => root.render(App, {}));
globalThis.leave = () => flushSync(() => root.unmount());
globalThis.shown = true;`,
};

let browser: any;
beforeAll(async () => void (browser = await chromium.launch()));
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  describe(name, () => {
    let page: any;
    beforeAll(async () => {
      const code = await bundle(name, SOURCES[name], { dev: true });
      page = await browser.newPage();
      await page.setContent('<main></main>');
      await page.addScriptTag({ type: 'module', content: code });
      await page.waitForFunction(() => (globalThis as any).shown);
    });

    for (const [field, tag] of [
      ['single', 'input'],
      ['multi', 'textarea'],
    ]) {
      test(`the ref of the ${tag} focuses and blurs it`, async () => {
        const seen = await page.evaluate((field: string) => {
          const ref = (globalThis as any)[field];
          const active = () => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.localName;
          if (!ref.current) return ['no field in the ref'];
          const out = [ref.current.localName];
          ref.current.focus();
          out.push(active());
          ref.current.blur();
          out.push(active());
          return out;
        }, field);
        assert.deepEqual(seen, [tag, field, 'body']);
      });
    }

    test('a function gets the field, and null when it leaves', async () => {
      const calls = () => page.evaluate(() => (globalThis as any).calls.join(', '));
      assert.equal(await calls(), 'heard');
      await page.evaluate(() => (globalThis as any).leave());
      assert.equal(await calls(), 'heard, null');
      assert.equal(await page.evaluate(() => String((globalThis as any).single.current)), 'null');
    });
  });
}
