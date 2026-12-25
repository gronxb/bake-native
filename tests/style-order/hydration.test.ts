// The server writes the family comment of webSourceOrder into the HTML. The client has to take that
// element as its own: the same text, no warning, and a right next update.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';
import { FAMILIES, firstRenders, styleOf, updates, VARIABLES, WHOLE_FAMILIES } from './families.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
const SOURCES = {
  react: {
    server: `import { renderToString } from 'react-dom/server'; import { View } from '@bake-native/react';
export const html = (style) => renderToString(<View testID="t" style={style}/>);`,
    client: `import { createRoot, hydrateRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { View } from '@bake-native/react';
const App = (p) => <View testID="t" style={p.style}/>;
globalThis.hydrate = (box, style) => { let root; flushSync(() => { root = hydrateRoot(box, <App style={style}/>); }); return (next) => flushSync(() => root.render(<App style={next}/>)); };
globalThis.create = (box, style) => { const root = createRoot(box); flushSync(() => root.render(<App style={style}/>)); };`,
  },
  octane: {
    server: `import { renderToString } from 'octane/server'; import { View } from '@bake-native/octane';
function App(p) @{ <View testID="t" style={p.style}/> }
export const html = (style) => { const out = renderToString(App, { style }); return out.html ?? out; };`,
    client: `import { createRoot, flushSync, hydrateRoot } from 'octane'; import { View } from '@bake-native/octane';
function App(p) @{ <View testID="t" style={p.style}/> }
globalThis.hydrate = (box, style) => { let root; flushSync(() => { root = hydrateRoot(box, App, { style }); }); return (next) => flushSync(() => root.render(App, { style: next })); };
globalThis.create = (box, style) => { const root = createRoot(box); flushSync(() => root.render(App, { style })); };`,
  },
};

const folder = mkdtempSync(join(tmpdir(), 'style-hydration-'));
let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
});

for (const name of ['react', 'octane'] as const) {
  // A development build, which is the one that warns.
  describe(name, () => {
    let page: any;
    let html: (style: any) => string;
    const messages: string[] = [];
    beforeAll(async () => {
      const [server, client] = await Promise.all([
        bundle(name, SOURCES[name].server, { dev: true, server: true }),
        bundle(name, SOURCES[name].client, { dev: true }),
      ]);
      const file = join(folder, name + '.mjs');
      writeFileSync(file, server);
      ({ html } = await import(/* @vite-ignore */ pathToFileURL(file).href));
      page = await browser.newPage();
      page.on('console', (message: any) => messages.push(message.text().slice(0, 1000)));
      page.on('pageerror', (error: any) => messages.push(String(error).slice(0, 300)));
      await page.setContent(`<style>:root{${VARIABLES}}</style><body></body>`);
      await page.addScriptTag({ type: 'module', content: client });
      await page.waitForFunction(() => (globalThis as any).hydrate, null, { timeout: 10_000 });
      messages.length = 0;
    });

    /** Hydrates the server's element, then updates it. A new element shows what it has to look like. */
    const run = (style: any, next: any, sent = html(style)) =>
      page.evaluate(
        async ([sent, style, next]: any[]) => {
          const box = document.body.appendChild(document.createElement('div'));
          const other = document.body.appendChild(document.createElement('div'));
          const { hydrate, create } = globalThis as any;
          const all = (element: Element) =>
            Object.fromEntries(
              [...getComputedStyle(element)].map((key) => [key, getComputedStyle(element).getPropertyValue(key)]),
            );
          box.innerHTML = sent;
          const view = box.querySelector<HTMLElement>('[data-testid=t]')!;
          const text = [view.getAttribute('style')];
          const render = hydrate(box, style);
          await new Promise((resolve) => setTimeout(resolve, 0));
          text.push(view.getAttribute('style'));
          create(other, style);
          const css = [view.style.cssText, other.querySelector<HTMLElement>('[data-testid=t]')!.style.cssText];
          const first = [all(view), all(other.querySelector('[data-testid=t]')!)];
          render(next);
          const kept = box.querySelector('[data-testid=t]') === view;
          const fresh = document.body.appendChild(document.createElement('div'));
          create(fresh, next);
          const used = [all(view), all(fresh.querySelector('[data-testid=t]')!)];
          for (const element of [box, other, fresh]) element.remove();
          return { text, css, first, kept, used };
        },
        [sent, style, next],
      );

    const families =
      name === 'react'
        ? Object.entries(FAMILIES).filter(([, { react }]) => react)
        : Object.entries({ ...FAMILIES, ...WHOLE_FAMILIES });
    for (const [title, family] of families) {
      const [[before], [after]] = [
        updates(family)['shorthand first: only the shorthand changes'],
        updates(family)['longhand first: only the longhand changes'],
      ].map(([first]) => [styleOf(first, family.base)]);
      for (const [order, style, next] of [
        [
          'shorthand first',
          before,
          styleOf(firstRenders(family)['a later entry sets the shorthand again'], family.base),
        ],
        ['longhand first', after, before],
      ] as const)
        test(`${title}, ${order}`, async () => {
          messages.length = 0;
          const { text, css, first, kept, used } = await run(style, next);
          assert.equal(text[1], text[0], 'hydration leaves the text of the server');
          // Chromium lists the sides that wait for a var() where it likes, so their order says nothing.
          const declarations = (list: string) =>
            list
              .split('; ')
              .map((one) => one.replace(/;$/, ''))
              .sort();
          assert.deepEqual(declarations(css[0]), declarations(css[1]), 'the server and the client write the same');
          assert.deepEqual(first[0], first[1], 'after hydration');
          assert.ok(kept, 'the element of the server stays');
          assert.deepEqual(used[0], used[1], 'after an update');
          // Octane compares the two texts, order included. Where Chromium lists the same declarations in another
          // order, Octane warns without a difference, and it did so before the comment existed (#584).
          const reordered = name === 'octane' && title in WHOLE_FAMILIES && css[0] !== css[1];
          assert.equal(messages.length, reordered ? 1 : 0, messages.join());
          if (reordered) assert.match(messages[0], /hydration mismatch[\s\S]*style: the server rendered/);
        });
    }

    // The server sends each text as it is, and the browser refuses an invalid one while it reads the HTML. In the
    // update an invalid text leaves the value of its key there, and a key that is gone is gone.
    for (const [style, next, before, after] of [
      [{ paddingTop: 4, padding: '1px 2px' }, { padding: '3px' }, '1px 2px 1px 2px', '3px 3px 3px 3px'],
      [{ paddingTop: 4, padding: 'foo' }, { padding: '3px' }, '4px 0px 0px 0px', '3px 3px 3px 3px'],
      [{ padding: 1, paddingTop: 'foo' }, { padding: 'foo' }, '1px 1px 1px 1px', '0px 1px 1px 1px'],
      [{ padding: 8 }, { padding: 'foo' }, '8px 8px 8px 8px', '8px 8px 8px 8px'],
    ] as const)
      test(`a text: ${JSON.stringify(style)}, then ${JSON.stringify(next)}`, async () => {
        messages.length = 0;
        const { text, first, kept, used } = await run(style, next);
        const sides = (css: any) => ['top', 'right', 'bottom', 'left'].map((side) => css[`padding-${side}`]).join(' ');
        assert.equal(text[1], text[0], 'hydration leaves the text of the server');
        assert.deepEqual(first[0], first[1], 'after hydration');
        assert.equal(sides(first[0]), before);
        assert.ok(kept, 'the element of the server stays');
        assert.equal(sides(used[0]), after);
        assert.deepEqual(messages, []);
      });

    test('a style of the server that differs gives a warning, so this test would see one', async () => {
      messages.length = 0;
      await run({ padding: 8 }, { padding: 8 }, html({ padding: 4 }));
      assert.match(messages.join(), /hydrat/i);
    });
  });
}
