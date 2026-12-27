// The box around the rows of a web <List> that scrolls inside itself, in Chromium. Each List stands beside a plain
// scroller with the same style whose rows are real blocks, and must look like it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const list = `<List {...p.list} className={p.className} style={p.style} data={p.data} keyExtractor={(row) => row}
  renderItem={({ item }) => <Row id={item} height={p.height}/>}/>`;
const row = (p: string) => `<View testID={${p}id} style={{ height: ${p}height }}>
  <View testID={'head ' + ${p}id} style={{ position: 'sticky', top: 0, height: 20 }}/></View>`;
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { List, View } from '@bake-native/react';
const Row = (p) => ${row('p.')};
const App = (p) => ${list};
globalThis.show = (box) => { const root = createRoot(box); return (props) => flushSync(() => root.render(<App {...props}/>)); };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { List, View } from '@bake-native/octane';
function Row(p) @{ ${row('p.')} }
function App(p) @{ ${list} }
globalThis.show = (box) => { const root = createRoot(box); return (props) => flushSync(() => root.render(App, props)); };`,
};

type Step = { to: number } | { row: number } | { count: number };
/** What a List and the plain scroller show at the start and after each step. */
async function compare({ props, style, className, count, height, steps }: any): Promise<any> {
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  };
  document.body.replaceChildren();
  const box = document.body.appendChild(document.createElement('div'));
  const render = (globalThis as any).show(box);
  const { plain, ...own } = props;
  const handle = { current: null as any };
  const model = document.body.appendChild(document.createElement('div'));
  for (const [name, value] of Object.entries({
    boxSizing: 'border-box',
    ...style,
    position: 'relative',
    overflowY: 'auto',
    display: 'block',
  }))
    (model.style as any)[name] = typeof value === 'number' ? value + 'px' : value;
  const fill = (rows: number) => {
    const data = Array.from({ length: rows }, (_, i) => 'r' + i);
    render({ list: plain ? own : { ...own, ref: handle, onScroll() {} }, style, className, data, height });
    model.replaceChildren(
      ...data.map((id) => {
        const real = document.createElement('div');
        real.dataset.testid = id;
        real.style.height = height + 'px';
        real.innerHTML = `<div data-testid="head ${id}" style="position:sticky;top:0;height:20px"></div>`;
        return real;
      }),
    );
  };
  fill(count);
  const node = box.querySelector('[role=list]') as HTMLElement;
  const look = (scroller: HTMLElement) => {
    const outer = scroller.getBoundingClientRect();
    const inView = [...scroller.querySelectorAll('[data-testid]')].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: (el as HTMLElement).dataset.testid, x: x - outer.x, y: y - outer.y, width, height };
    });
    return {
      size: [outer.width, outer.height, scroller.scrollHeight, scroller.clientHeight, scroller.scrollTop],
      rows: inView
        .filter((el) => el.y < outer.height && el.y + el.height > 0)
        .sort((a, b) => a.y - b.y || a.height - b.height),
    };
  };
  const got = [];
  for (const step of [null, ...steps]) {
    if (step?.to !== undefined) node.scrollTop = model.scrollTop = step.to;
    if (step?.row !== undefined) {
      handle.current.scrollToIndex({ index: step.row });
      model.scrollTop = (model.children[step.row] as HTMLElement).offsetTop;
    }
    if (step?.count !== undefined) fill(step.count);
    await frames();
    got.push([look(node), look(model)]);
  }
  return { got, children: [...node.children].map((el) => el.hasAttribute('data-bake-slot')) };
}

const KINDS: [string, (height: number) => object][] = [
  ['an estimated row height', (height) => ({ estimatedItemHeight: height })],
  ['a fixed row height', (height) => ({ itemHeight: height })],
  ['a fixed row height, no ref and no onScroll', (height) => ({ itemHeight: height, plain: true })],
];
const box = {
  width: 200,
  height: 150,
  paddingTop: 10,
  paddingRight: 20,
  paddingBottom: 30,
  paddingLeft: 40,
  scrollbarWidth: 'none',
};
const CASES: [string, { style?: object; className?: string; count: number; height?: number; steps?: Step[] }][] = [
  ['no rows, then some, then none', { count: 0, steps: [{ count: 9 }, { to: 1e6 }, { count: 0 }] }],
  ['rows that are lower than the box', { count: 2 }],
  ['the padding at the end is in the scroll range', { count: 9, steps: [{ to: 1e6 }] }],
  ['scrollToIndex to the last row and to the first', { count: 9, steps: [{ row: 8 }, { row: 0 }] }],
  [
    'a sticky head stays at the edge of the List until its row ends',
    { count: 9, height: 400, steps: [{ to: 100 }, { to: 395 }, { to: 405 }, { to: 420 }] },
  ],
  ...['block', 'flex', 'grid', 'inline-block'].map((display): any => [
    `display: ${display}`,
    { style: { display }, count: 9, steps: [{ to: 1e6 }] },
  ]),
  ['a class with display: flex', { className: 'flex', count: 9, steps: [{ to: 1e6 }] }],
  ['a class that centers in a column', { className: 'flex column center', count: 9, steps: [{ to: 1e6 }] }],
  ['a class that centers', { className: 'flex center', count: 9, steps: [{ to: 1e6 }] }],
  ['a class that centers rows that are lower than the box', { className: 'flex center', count: 1 }],
];

const sheet = (name: string) =>
  readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');

test('both renderers have the same rule for the List', () => {
  const rule = (name: string) => sheet(name).match(/:where\(\.bake-view\[data-bake-virtual\]\) \{[^}]*\}/g);
  assert.equal(rule('react')?.length, 1);
  assert.deepEqual(rule('react'), rule('octane'));
});

for (const name of ['react', 'octane'] as const)
  describe(name, () => {
    let browser: any;
    let page: any;
    beforeAll(async () => {
      browser = await chromium.launch();
      page = await browser.newPage();
      await page.setContent(
        `<style>${sheet(name)} body { margin: 0; width: 400px } .flex { display: flex } .column { flex-direction: column } .center { align-items: center; justify-content: center; align-content: center }</style><body></body>`,
      );
      await page.addScriptTag({ type: 'module', content: await bundle(name, APPS[name], {}) });
      await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
    }, 60_000);
    afterAll(() => browser?.close());

    for (const [kind, props] of KINDS)
      for (const [title, { style, className, count, height = 50, steps = [] }] of CASES)
        test(`${kind}: ${title}`, async () => {
          const own: any = props(height);
          const mine = own.plain ? steps.filter((step) => !('row' in step)) : steps;
          const { got } = await page.evaluate(compare, {
            ...{ props: own, style: { ...box, ...style }, className, count, height, steps: mine },
          });
          for (const [list, model] of got) assert.deepEqual(list, model);
        });

    test('the rows have one element around them, and none in a List that scrolls with the page', async () => {
      for (const [kind, props] of KINDS) {
        const { children } = await page.evaluate(compare, {
          props: props(50),
          style: box,
          count: 2,
          height: 50,
          steps: [],
        });
        assert.deepEqual(children, [false], kind);
      }
      const children = await page.evaluate(() => {
        document.body.replaceChildren();
        const box = document.body.appendChild(document.createElement('div'));
        (globalThis as any).show(box)({ list: { itemHeight: 50 }, data: ['r0', 'r1'], height: 50 });
        const node = box.querySelector('[role=list]') as HTMLElement;
        return [node.offsetHeight, ...[...node.children].map((el) => el.hasAttribute('data-bake-slot'))];
      });
      assert.deepEqual(children, [100, true, true]);
    });
  });
