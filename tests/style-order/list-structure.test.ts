// What a screen reader and Tab find in a web <List> that scrolls inside itself, in Chromium: the rows belong to the
// list, whatever elements the renderer puts around them.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const style = '{{ height: 200, width: 300, padding: 10 }}';
const list = `<List {...p.list} style=${style} data={p.data} keyExtractor={(row) => row} renderItem={({ item }) => <Row name={item}/>}/>`;
const inner = `<List itemHeight={20} style={{ height: 40 }} data={['in 0', 'in 1']} keyExtractor={(row) => row}
  renderItem={({ item }) => <View role="listitem" aria-label={item}/>}/>`;
const react = `import { List, TextInput, View } from '@bake-native/react';
const Row = ({ name }) => <View role="listitem" aria-label={name} style={{ height: 50 }}><TextInput accessibilityLabel={'field ' + name}/>{name === 'row 1' ? ${inner} : null}</View>;
const App = (p) => ${list};`;
const octane = `import { List, TextInput, View } from '@bake-native/octane';
function Row(p) @{ <View role="listitem" aria-label={p.name} style={{ height: 50 }}><TextInput accessibilityLabel={'field ' + p.name}/>@if (p.name === 'row 1') { ${inner} }</View> }
function App(p) @{ ${list} }`;
const APPS = {
  react: {
    client: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; ${react}
globalThis.show = (box, props) => flushSync(() => createRoot(box).render(<App {...props}/>));`,
    server: `import { renderToString } from 'react-dom/server'; ${react}
export default (props) => renderToString(<App {...props}/>);`,
  },
  octane: {
    client: `import { createRoot, flushSync } from 'octane'; ${octane}
globalThis.show = (box, props) => flushSync(() => createRoot(box).render(App, props));`,
    server: `import { renderToString } from 'octane/server'; ${octane}
export default (props) => renderToString(App, props).html;`,
  },
};
const KINDS = { 'a fixed row height': { itemHeight: 50 }, 'an estimated row height': { estimatedItemHeight: 50 } };

/** The nodes of the accessibility tree from the outer list on, as `role name` with their children. */
async function tree(page: any) {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  const byId = new Map<string, any>(nodes.map((node: any) => [node.nodeId, node]));
  const read = (node: any): any[] => {
    const inside = (node.childIds ?? []).flatMap((id: string) => (byId.has(id) ? read(byId.get(id)) : []));
    const name = [node.role.value, node.name?.value].filter(Boolean).join(' ');
    // An element without a role and a name: ARIA looks through it for the items of a list.
    if (node.ignored || name === 'generic') return inside;
    return [inside.length ? [name, inside] : name];
  };
  return read(nodes.find((node: any) => !node.ignored && node.role.value === 'list'));
}
const field = (name: string) => `textbox field ${name}`;
const expected = [
  [
    'list',
    [
      ['listitem row 0', [field('row 0')]],
      ['listitem row 1', [field('row 1'), ['list', ['listitem in 0', 'listitem in 1']]]],
      ['listitem row 2', [field('row 2')]],
    ],
  ],
];

const folder = mkdtempSync(join(tmpdir(), 'list-structure-'));
let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
});

for (const name of ['react', 'octane'] as const)
  describe(name, () => {
    let client: string;
    let server: (props: object) => string;
    const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
    const html = (body: string) => `<style>${css}</style><body><div id="root">${body}</div></body>`;
    beforeAll(async () => {
      client = await bundle(name, APPS[name].client, {});
      const file = join(folder, name + '.mjs');
      writeFileSync(file, await bundle(name, APPS[name].server, { server: true }));
      server = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
    }, 60_000);
    const open = async (props: object) => {
      const page = await browser.newPage();
      await page.setContent(html(''));
      await page.addScriptTag({ type: 'module', content: client });
      await page.waitForFunction(() => (globalThis as any).show);
      await page.evaluate((p: any) => (globalThis as any).show(document.getElementById('root'), p), props);
      return page;
    };

    for (const [kind, list] of Object.entries(KINDS)) {
      const data = ['row 0', 'row 1', 'row 2'];
      test(`${kind}: the list owns its items`, async () => {
        const page = await open({ list, data });
        assert.deepEqual(await tree(page), expected);
        await page.close();
      });

      test(`${kind}: the list owns its items in the HTML of the server`, async () => {
        const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
        await page.setContent(html(server({ list, data })));
        assert.deepEqual(await tree(page), expected);
        await page.context().close();
      });

      test(`${kind}: Tab after the row with the focus went out of view and came back`, async () => {
        const page = await open({ list, data: Array.from({ length: 200 }, (_, i) => 'row ' + (i + 10)) });
        const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
        const scroll = async (y: number) => {
          await page.evaluate((top: number) => (document.querySelector('[role=list]')!.scrollTop = top), y);
          await page.waitForTimeout(100);
        };
        const got: string[] = [];
        for (const key of ['Tab', 'Shift+Tab']) {
          await page.getByLabel('field row 13', { exact: true }).focus();
          await scroll(6000);
          got.push(await focused());
          await scroll(0);
          got.push(await focused());
          await page.keyboard.press(key);
          got.push(await focused());
        }
        // A row that leaves the view gives the focus up and does not hand it to the row that takes its place. With a
        // fixed height its element stays, so Tab goes on from there. Otherwise it is gone, and Tab starts at the page.
        const [next, previous] =
          kind === 'a fixed row height' ? ['field row 13', 'field row 12'] : ['field row 10', ''];
        assert.deepEqual(got, ['', '', next, '', '', previous]);
        await page.close();
      });
    }
  });
