// A Pressable inside a Pressable on the web, in Chromium: React and Octane, from the server's HTML and without it.
// tests/e2e/inner-button compares the element itself with a real <button>.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from '../style-order/bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
const read = (path: string) => readFileSync(join(import.meta.dirname, '../../packages', path), 'utf8');

const SCREEN = `<Pressable testID="outer" disabled={p.outerOff} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
    onPress={() => log('outer')} onLongPress={() => log('outer long')} delayLongPress={p.wait}
    onPressIn={() => log('outer in')} onPressOut={() => log('outer out')}>
    <Text>Row</Text>
    <Pressable testID="inner" disabled={p.off} style={p.style} accessibilityRole={p.role} delayLongPress={p.wait}
      onLongPress={p.wait ? () => log('inner long') : undefined} onPressIn={p.wait ? () => log('inner in') : undefined}
      onPress={(event) => { log('inner'); if (p.stops) event.stopPropagation(); }}>
      <Text testID="text">Menu</Text>
    </Pressable>
  </Pressable>`;
const LOG = 'const log = (name) => globalThis.log?.push(name);';

const SOURCES = {
  react: (() => {
    const app = `import { Pressable, Text } from '@bake-native/react'; ${LOG}
const App = (p) => ${SCREEN};
const One = () => <Pressable testID="outer"><Text>Row</Text></Pressable>;`;
    return {
      server: `import { renderToString } from 'react-dom/server'; ${app}
export const html = (props) => renderToString(<App {...props}/>); export const one = () => renderToString(<One/>);`,
      client: `import { createRoot, hydrateRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; ${app}
globalThis.mount = (box, props, sent) => { let root; flushSync(() => { if (sent) root = hydrateRoot(box, <App {...props}/>); else { root = createRoot(box); root.render(<App {...props}/>); } });
  return (next) => flushSync(() => root.render(<App {...next}/>)); };`,
    };
  })(),
  octane: (() => {
    const app = `import { Pressable, Text } from '@bake-native/octane'; ${LOG}
function App(p) @{ ${SCREEN} }
function One() @{ <Pressable testID="outer"><Text>Row</Text></Pressable> }`;
    return {
      server: `import { renderToString } from 'octane/server'; ${app}
const text = (out) => out.html ?? out;
export const html = (props) => text(renderToString(App, props)); export const one = () => text(renderToString(One, {}));`,
      client: `import { createRoot, flushSync, hydrateRoot } from 'octane'; ${app}
globalThis.mount = (box, props, sent) => { let root; flushSync(() => { if (sent) root = hydrateRoot(box, App, props); else { root = createRoot(box); root.render(App, props); } });
  return (next) => flushSync(() => root.render(App, next)); };`,
    };
  })(),
};

const folder = mkdtempSync(join(tmpdir(), 'nested-press-'));
let browser: any;
beforeAll(async () => void (browser = await chromium.launch()));
afterAll(async () => {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
});

for (const name of ['react', 'octane'] as const) {
  // A development build, which is the one that warns.
  describe(name, () => {
    let client: string;
    let page: any;
    let css: string;
    let html: (props: object) => string;
    let one: () => string;
    const messages: string[] = [];
    beforeAll(async () => {
      const [server, script] = await Promise.all([
        bundle(name, SOURCES[name].server, { dev: true, server: true }),
        bundle(name, SOURCES[name].client, { dev: true }),
      ]);
      const file = join(folder, name + '.mjs');
      writeFileSync(file, server);
      ({ html, one } = await import(/* @vite-ignore */ pathToFileURL(file).href));
      client = script;
      css = read('core/src/controls.css') + read(name + '/src/primitives.css');
      page = await browser.newPage({ hasTouch: true });
      page.on('console', (message: any) => messages.push(message.text().slice(0, 600)));
      page.on('pageerror', (error: any) => messages.push(String(error).slice(0, 600)));
    });

    const content = (sent: string) => page.setContent(`<style>${css}</style><div id="box">${sent}</div>`);

    /** Shows the screen: `sent` is the server's HTML, parsed as a page's own, or nothing. */
    async function show(props: object, sent = false) {
      messages.length = 0;
      await content(sent ? html(props) : '');
      await page.evaluate(() => delete (globalThis as any).mount);
      await page.addScriptTag({ type: 'module', content: client });
      await page.waitForFunction(() => (globalThis as any).mount);
      await page.evaluate(
        ([props, sent]: any[]) => {
          const g = globalThis as any;
          g.log = [];
          g.render = g.mount(document.getElementById('box'), props, sent);
        },
        [props, sent],
      );
      const box = (await page.getByTestId('inner').boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    const log = () => page.evaluate(() => (globalThis as any).log.splice(0).join(', '));
    const tags = () =>
      page.evaluate(() =>
        ['outer', 'inner'].map((id) => document.querySelector(`[data-testid=${id}]`)!.localName).join(' > '),
      );

    test('is one button in the other, from the server too, with no warning', async () => {
      for (const sent of [false, true]) {
        await show({}, sent);
        assert.equal(await tags(), 'button > bakenative-button');
        assert.ok(
          await page.evaluate(() => document.querySelector('[data-testid=outer] [data-testid=inner]') !== null),
          'the parser leaves the inner one inside the outer one',
        );
        assert.deepEqual(messages, []);
      }
    });

    test('looks the same before the script runs', async () => {
      const looks = () =>
        page.evaluate(() => {
          const style = getComputedStyle(document.querySelector('[data-testid=inner]')!);
          return Object.fromEntries([...style].map((key) => [key, style.getPropertyValue(key)]));
        });
      for (const off of [false, true]) {
        await content(html({ off }));
        const before = await looks();
        await show({ off }, true);
        assert.deepEqual(await looks(), before);
      }
    });

    test('a single one stays a <button>', () => {
      assert.match(one(), /<button\b/);
      assert.doesNotMatch(one(), /bakenative-button|role=/);
    });

    test('a press runs the inner handler and then the outer one, unless it stops', async () => {
      for (const stops of [false, true]) {
        const at = await show({ stops });
        const expected = stops ? 'inner' : 'inner, outer';
        await page.mouse.click(at.x, at.y);
        assert.equal(await log(), 'outer in, outer out, ' + expected);
        await page.getByTestId('inner').focus();
        await page.keyboard.press('Enter');
        assert.equal(await log(), expected);
        await page.keyboard.press('Space');
        assert.equal(await log(), expected);
      }
    });

    test('a disabled inner one ends the press, on its box and on its text', async () => {
      const at = await show({ off: true, wait: 100 });
      const outer = page.getByTestId('outer');
      const box = await page.getByTestId('inner').boundingBox();
      for (const point of [at, { x: box.x + 1, y: box.y + 1 }]) {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await page.waitForTimeout(200);
        assert.equal(await outer.evaluate((element: Element) => getComputedStyle(element).opacity), '1');
        await page.mouse.up();
        await page.touchscreen.tap(point.x, point.y);
      }
      assert.equal(await log(), '');
      const inner = page.getByTestId('inner');
      assert.equal(await inner.evaluate((element: Element) => element.matches(':disabled')), true);
      assert.equal(await inner.getAttribute('aria-disabled'), 'true');
      assert.equal(await inner.getAttribute('tabindex'), null);
      // Enabled again, it is pressed.
      await page.evaluate(() => (globalThis as any).render({ off: false }));
      await page.mouse.click(at.x, at.y);
      assert.equal(await log(), 'outer in, outer out, inner, outer');
      assert.equal(await inner.getAttribute('tabindex'), '0');
    });

    test('an enabled inner one in a disabled one is not pressed by mouse, touch, key or script', async () => {
      const at = await show({ outerOff: true, wait: 100 });
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.waitForTimeout(200);
      await page.mouse.up();
      await page.mouse.click(at.x, at.y);
      await page.touchscreen.tap(at.x, at.y);
      await page.getByTestId('inner').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      // A screen reader's press is a click like this one.
      await page.getByTestId('inner').evaluate((element: HTMLElement) => element.click());
      assert.equal(await log(), '');
      await page.evaluate(() => (globalThis as any).render({ outerOff: false }));
      await page.mouse.click(at.x, at.y);
      assert.equal(await log(), 'outer in, outer out, inner, outer');
    });

    test('one that is disabled while it is held is no long press, and the next press is a press', async () => {
      for (const off of [{ off: true }, { outerOff: true }]) {
        const at = await show({ wait: 300 });
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await page.evaluate((next: object) => (globalThis as any).render({ wait: 300, ...next }), off);
        await page.waitForTimeout(500);
        await page.mouse.up();
        const heard = (await log()).split(', ').filter((name: string) => !/ (in|out)$/.test(name));
        assert.deepEqual(heard, [], JSON.stringify(off));
        await page.evaluate(() => (globalThis as any).render({}));
        await page.mouse.click(at.x, at.y);
        assert.match(await log(), /inner, outer$/);
      }
    });

    test('a press goes through an inner one with pointer-events: none', async () => {
      const at = await show({ off: true, style: { pointerEvents: 'none' } });
      await page.mouse.click(at.x, at.y);
      assert.equal(await log(), 'outer in, outer out, outer');
    });

    test('keeps a role of its own', async () => {
      await show({ role: 'tab' });
      assert.equal(await page.getByTestId('inner').getAttribute('role'), 'tab');
    });
  });
}
