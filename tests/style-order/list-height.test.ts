// The height of a <List> in Chromium: the components, on the web views and the styles that an app gets, at two
// device scales. `bake-core/tests/list_shrinks.rs` compares the native List with these numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const list = '<List data={DATA} itemHeight={36} renderItem={() => null} style={p.list}/>';
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { List, View } from '@bake-native/react';
const DATA = Array.from({ length: 10 }, (_, i) => i);
const App = (p) => <View style={p.box}>{p.before ? <View style={p.before}/> : null}${list}</View>;
globalThis.show = (props) => { const box = document.body.appendChild(document.createElement('div')); flushSync(() => createRoot(box).render(<App {...props}/>)); return box; };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { List, View } from '@bake-native/octane';
const DATA = Array.from({ length: 10 }, (_, i) => i);
function App(p) @{ <View style={p.box}>@if (p.before) { <View style={p.before}/> }${list}</View> }
globalThis.show = (props) => { const box = document.body.appendChild(document.createElement('div')); flushSync(() => createRoot(box).render(App, props)); return box; };`,
};

const card = { height: 108, borderWidth: 1, borderStyle: 'solid', overflow: 'hidden' };
const header = { height: 40, flexShrink: 0 };
const CASES: [
  string,
  { box: object; list: object; before?: object },
  Record<number, [width: number, height: number]>,
][] = [
  [
    'a List as high as the card around it',
    { box: card, list: { height: 108 } },
    { 1: [298, 106], 2.625: [298.476, 106.476] },
  ],
  [
    'the same List with flexShrink 0',
    { box: card, list: { height: 108, flexShrink: 0 } },
    { 1: [298, 108], 2.625: [298.476, 108] },
  ],
  [
    'a List below a header',
    { box: { height: 100 }, before: header, list: { height: 100 } },
    { 1: [300, 60], 2.625: [300, 60] },
  ],
  [
    'a List with a minimum height',
    { box: { height: 100 }, before: header, list: { height: 100, minHeight: 80 } },
    { 1: [300, 80], 2.625: [300, 80] },
  ],
  ['a List without a height', { box: { height: 100 }, before: header, list: {} }, { 1: [300, 60], 2.625: [300, 60] }],
  [
    'a List with a width in a row',
    { box: { flexDirection: 'row', height: 100 }, before: { width: 40 }, list: { width: 120 } },
    { 1: [120, 100], 2.625: [120, 100] },
  ],
  [
    'a List wider than its row',
    { box: { flexDirection: 'row', height: 100 }, before: { width: 40, flexShrink: 0 }, list: { width: 300 } },
    { 1: [260, 100], 2.625: [260, 100] },
  ],
];

for (const scale of [1, 2.625])
  describe(`at ${scale}`, () => {
    let browser: any;
    beforeAll(async () => {
      browser = await chromium.launch({ args: [`--force-device-scale-factor=${scale}`] });
    });
    afterAll(() => browser?.close());

    for (const name of ['react', 'octane'] as const)
      describe(name, () => {
        let page: any;
        beforeAll(async () => {
          const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
          page = await (await browser.newContext({ viewport: null })).newPage();
          await page.setContent(`<style>${css} body { margin: 0; width: 300px }</style><body></body>`);
          await page.addScriptTag({ type: 'module', content: await bundle(name, APPS[name], {}) });
          await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
          assert.equal(await page.evaluate(() => devicePixelRatio), scale);
        });
        for (const [title, props, expected] of CASES)
          test(title, async () => {
            const got = await page.evaluate((props: any) => {
              const { width, height } = (globalThis as any)
                .show(props)
                .querySelector('[role=list]')
                .getBoundingClientRect();
              return [width, height].map((side) => Math.round(side * 1000) / 1000);
            }, props);
            assert.deepEqual(got, expected[scale]);
          });
      });
  });
