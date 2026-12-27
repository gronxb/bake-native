// A web <List> that scrolls inside itself has one element around its rows, also in the HTML of the server. The client
// takes the elements of the server as its own, without a warning.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const list = `<List {...p.list} style={{ height: 200, width: 300, padding: 10 }} data={p.data} keyExtractor={(row) => row}
  renderItem={({ item }) => <View aria-label={item} style={{ height: 50 }}/>}/>`;
const react = `import { List, View } from '@bake-native/react'; const App = (p) => ${list};`;
const octane = `import { List, View } from '@bake-native/octane'; function App(p) @{ ${list} }`;
const APPS = {
  react: {
    client: `import { hydrateRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; ${react}
globalThis.hydrate = (box, props) => { let root; flushSync(() => { root = hydrateRoot(box, <App {...props}/>); });
  return (next) => flushSync(() => root.render(<App {...next}/>)); };`,
    server: `import { renderToString } from 'react-dom/server'; ${react}
export default (props) => renderToString(<App {...props}/>);`,
  },
  octane: {
    client: `import { flushSync, hydrateRoot } from 'octane'; ${octane}
globalThis.hydrate = (box, props) => { let root; flushSync(() => { root = hydrateRoot(box, App, props); });
  return (next) => flushSync(() => root.render(App, next)); };`,
    server: `import { renderToString } from 'octane/server'; ${octane}
export default (props) => renderToString(App, props).html;`,
  },
};
const KINDS = { 'a fixed row height': { itemHeight: 50 }, 'an estimated row height': { estimatedItemHeight: 50 } };
const DATA = Array.from({ length: 30 }, (_, i) => `row ${i}`);

const folder = mkdtempSync(join(tmpdir(), 'list-hydration-'));
let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
});

for (const name of ['react', 'octane'] as const)
  // A development build, which is the one that warns.
  describe(name, () => {
    let client: string;
    let server: (props: object) => string;
    const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
    beforeAll(async () => {
      const [module, page] = await Promise.all([
        bundle(name, APPS[name].server, { dev: true, server: true }),
        bundle(name, APPS[name].client, { dev: true }),
      ]);
      client = page;
      const file = join(folder, name + '.mjs');
      writeFileSync(file, module);
      server = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
    }, 60_000);

    /** Hydrates the HTML of a list with `sent` as the page of `props`, and then adds a row at the front. */
    const run = async (sent: object, props: any) => {
      const page = await browser.newPage();
      const messages: string[] = [];
      // React says of each web List with a fixed row height that a div has no `onLayout`, with or without a server.
      page.on('console', (message: any) => {
        const text = message.text().slice(0, 1000);
        if (!/^Unknown event handler property .* onLayout$/.test(text)) messages.push(text);
      });
      page.on('pageerror', (error: any) => messages.push(String(error).slice(0, 300)));
      await page.setContent(`<style>${css}</style><body><div id="root">${server(sent)}</div></body>`);
      await page.addScriptTag({ type: 'module', content: client });
      await page.waitForFunction(() => (globalThis as any).hydrate);
      messages.length = 0;
      const seen = await page.evaluate(async (props: any) => {
        const box = document.getElementById('root')!;
        const own = () => {
          const node = box.querySelector('[role=list]')!;
          return [node, node.firstElementChild!, box.querySelector('[aria-label="row 0"]')!];
        };
        const top = () => own()[2].getBoundingClientRect().top - own()[0].getBoundingClientRect().top;
        const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const before = own();
        const children = before[0].childElementCount;
        const render = (globalThis as any).hydrate(box, props);
        await frames();
        const kept = own().map((node, i) => node === before[i]);
        const first = top();
        render({ ...props, data: ['new', ...props.data] });
        await frames();
        return { children, kept, tops: [first, top()] };
      }, props);
      await page.close();
      return { ...seen, messages };
    };

    for (const [kind, props] of Object.entries(KINDS))
      test(`${kind}: the list of the server is the list of the client`, async () => {
        const all = { list: props, data: DATA };
        assert.deepEqual(await run(all, all), { children: 1, kept: [true, true, true], tops: [10, 60], messages: [] });
      });

    test('a row of the server that differs gives a warning, so this test would see one', async () => {
      const all = { list: KINDS['a fixed row height'], data: DATA };
      const { messages } = await run({ ...all, data: ['row 0', 'other', ...DATA.slice(2)] }, all);
      assert.match(messages.join(), /hydrat/i);
    });
  });
