// The rows of a <List> with padding and a border in Chromium: the components of both renderers, on the web views and
// the styles that an app gets, step by step beside docs/design/list-place/padding.json.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
const read = (path: string) => readFileSync(join(import.meta.dirname, '../..', path), 'utf8');

type Place = { offset: number; content: number; viewport: number; fromEnd: number; rows: number[][] };
type Step = {
  to?: number | 'end';
  row?: number;
  height?: number;
  padding?: (number | string)[];
  heights?: object;
  add?: number;
};
type Case = {
  name: string;
  start: 'top' | 'inverted' | 'end';
  border: number;
  padding: (number | string)[] | 'inline-start';
  count: number;
  show: number[];
  alignToEnd?: boolean;
  across?: boolean;
  rtl?: boolean;
  sticky?: number;
  height?: number;
  at: Place;
  steps: (Step & { at: Place })[];
};
const measured: Case[] = JSON.parse(read('docs/design/list-place/padding.json')).cases;
// A List has no horizontal rows and no sticky ones. Away from its end a `stickyToBottom` List is a column that starts
// at its top, so more padding below does not move it: 'not at its end, a column'. A `column-reverse` moves.
const cases = measured.filter(
  (c) => !c.across && c.sticky === undefined && c.name !== 'not at its end, more padding below',
);

const list = `<List {...p.list} className={p.className} style={p.style} data={p.data} keyExtractor={(row) => row.id} overscan={5}
  renderItem={({ item }) => <Row item={item}/>}/>`;
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { List, View } from '@bake-native/react';
const Row = ({ item }) => <View testID={item.id} style={{ height: item.height }}/>;
const App = (p) => ${list};
globalThis.show = (box) => { const root = createRoot(box); return { render: (props) => flushSync(() => root.render(<App {...props}/>)), end: () => root.unmount() }; };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { List, View } from '@bake-native/octane';
function Row(p) @{ <View testID={p.item.id} style={{ height: p.item.height }}/> }
function App(p) @{ ${list} }
globalThis.show = (box) => { const root = createRoot(box); return { render: (props) => flushSync(() => root.render(App, props)), end: () => root.unmount() }; };`,
};
const SERVER = {
  react: `import { renderToString } from 'react-dom/server'; import { List, View } from '@bake-native/react';
const Row = ({ item }) => <View testID={item.id} style={{ height: item.height }}/>;
const App = (p) => ${list};
export default (props) => renderToString(<App {...props}/>);`,
  octane: `import { renderToString } from 'octane/server'; import { List, View } from '@bake-native/octane';
function Row(p) @{ <View testID={p.item.id} style={{ height: p.item.height }}/> }
function App(p) @{ ${list} }
export default (props) => renderToString(App, props).html;`,
};

const styleOf = (c: Case, { padding = c.padding, height = c.height ?? 150 }: Partial<Case> = {}) => ({
  width: 200,
  height,
  borderWidth: c.border,
  borderStyle: 'solid',
  scrollbarWidth: 'none',
  ...(padding === 'inline-start'
    ? {}
    : { paddingTop: padding[0], paddingRight: padding[1], paddingBottom: padding[2], paddingLeft: padding[3] }),
});
const rowsOf = (count: number) => Array.from({ length: count }, (_, i) => ({ id: 'r' + i, height: 50 }));

/** Runs the steps of a case on a List. A scroll `to` an offset is one of the reader, to the `end` or a `row` one of the app. */
async function history([c, listProps, styles, data]: any): Promise<any> {
  const g = globalThis as any;
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  };
  const box = document.body.appendChild(document.createElement('div'));
  box.dir = c.rtl ? 'rtl' : 'ltr';
  const app = g.show(box);
  const handle = { current: null as any };
  let event: any = null;
  const extra = listProps.plain ? {} : { ref: handle, onScroll: (e: any) => (event = { ...e }) };
  const { plain, ...own } = listProps;
  let style = styles[0];
  const className = c.padding === 'inline-start' ? 'inline-start' : undefined;
  const render = () => app.render({ list: { ...own, ...extra }, className, style, data });
  render();
  const node = box.querySelector('[role=list]') as HTMLElement;
  const look = async () => {
    await frames();
    const outer = node.getBoundingClientRect();
    const place = {
      offset: node.scrollTop,
      content: node.scrollHeight,
      viewport: node.clientHeight,
      fromEnd: node.scrollHeight - node.clientHeight - node.scrollTop,
      rows: c.show.map((i: number) => {
        const { x, y, width, height } = box.querySelector(`[data-testid=r${i}]`)!.getBoundingClientRect();
        return [x - outer.x, y - outer.y, width, height];
      }),
    };
    return { place, event };
  };
  const got = [await look()];
  for (const [i, step] of c.steps.entries()) {
    event = null;
    if (step.to === 'end' && !plain) handle.current.scrollToEnd();
    else if (step.to !== undefined) node.scrollTop = step.to === 'end' ? 1e6 : step.to;
    if (step.row !== undefined) handle.current.scrollToIndex({ index: step.row });
    if (step.padding) style = styles[i + 1];
    if (step.heights) data = data.map((row: any, r: number) => ({ ...row, height: step.heights[r] ?? row.height }));
    if (step.add) {
      const from = data.length;
      data = [...data, ...Array.from({ length: step.add }, (_, n) => ({ id: 'r' + (from + n), height: 50 }))];
    }
    if (step.padding || step.heights || step.add) render();
    got.push(await look());
  }
  app.end();
  box.remove();
  return got;
}

const folder = mkdtempSync(join(tmpdir(), 'list-padding-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

for (const name of ['react', 'octane'] as const)
  describe(name, () => {
    let browser: any;
    let page: any;
    let still: any;
    let server: (props: object) => string;
    const css = read(`packages/${name}/src/primitives.css`);
    const html = (body: string) =>
      `<style>${css} body { margin: 0; width: 400px } .inline-start { padding-inline-start: 40px }</style><body>${body}</body>`;
    beforeAll(async () => {
      browser = await chromium.launch();
      page = await browser.newPage();
      still = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
      await page.setContent(html(''));
      await page.addScriptTag({ type: 'module', content: await bundle(name, APPS[name], {}) });
      await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
      const file = join(folder, name + '.mjs');
      writeFileSync(file, await bundle(name, SERVER[name], { server: true }));
      server = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
    }, 60_000);
    afterAll(() => browser?.close());

    const kinds: [string, object, (c: Case) => boolean][] = [
      ['an estimated row height', { estimatedItemHeight: 50 }, () => true],
      ['a fixed row height', { itemHeight: 50 }, (c) => !c.steps.some((step) => step.heights)],
      [
        'a fixed row height, no ref and no onScroll',
        { itemHeight: 50, plain: true },
        (c) => c.start === 'top' && !c.alignToEnd && !c.steps.some((step) => step.heights || step.row !== undefined),
      ],
    ];
    for (const [kind, props, runs] of kinds)
      for (const c of cases.filter(runs))
        test(`${kind}: ${c.name}`, async () => {
          const own = {
            ...props,
            ...(c.start === 'inverted' && { inverted: true }),
            ...(c.start === 'end' && { stickyToBottom: true }),
            ...(c.alignToEnd && { alignToEnd: true }),
          };
          const styles = [styleOf(c), ...c.steps.map((step) => styleOf(c, step))];
          const got = await page.evaluate(history, [c, own, styles, rowsOf(c.count)]);
          assert.deepEqual(
            got.map((state: any) => state.place),
            [c.at, ...c.steps.map((step) => step.at)],
          );
          // The app hears the numbers of the browser. 24 px from the end is still at the end.
          for (const { place, event } of got)
            if (event)
              assert.deepEqual(event, {
                scrollOffset: place.offset,
                contentHeight: place.content,
                viewportHeight: place.viewport,
                isAtEnd: place.fromEnd <= 24,
              });
        });

    for (const [kind, props] of kinds)
      test(`${kind}: the rows are at their place in the HTML of the server`, async () => {
        const c = cases.find((c) => c.name === 'padding and a border')!;
        const { plain, ...own } = props as any;
        const list = plain ? own : { ...own, onScroll() {} };
        await still.setContent(html(server({ list, style: styleOf(c), data: rowsOf(c.count) })));
        const boxOf = async (selector: string) =>
          Object.values(await still.locator(selector).boundingBox()) as number[];
        const outer = await boxOf('[role=list]');
        assert.deepEqual(outer.slice(2), [200, 150]);
        for (const [n, i] of c.show.entries()) {
          const [x, y, width, height] = await boxOf(`[data-testid=r${i}]`);
          assert.deepEqual([x! - outer[0]!, y! - outer[1]!, width, height], c.at.rows[n]);
        }
      });

    test('a row that is taller than all the rows does not make the box or the other rows higher', async () => {
      const c = { ...cases.find((c) => c.name === 'padding and a border')!, show: [0, 1], steps: [] };
      const data = rowsOf(2);
      data[1]!.height = 900;
      const [{ place }] = await page.evaluate(history, [c, { itemHeight: 50 }, [styleOf(c)], data]);
      assert.deepEqual(place.rows[0], [42, 12, 136, 50]);
      assert.equal(place.viewport, 146);
    });

    for (const own of [{ display: 'flex' }, { alignItems: 'center', justifyContent: 'center', alignContent: 'center' }])
      test(`the rows stay in a List with ${JSON.stringify(own)}`, async () => {
        const c = { ...cases.find((c) => c.name === 'no padding and no border')!, show: [0, 1], steps: [] };
        const [{ place }] = await page.evaluate(history, [
          c,
          { itemHeight: 50 },
          [{ ...styleOf(c), ...own }],
          rowsOf(2),
        ]);
        assert.deepEqual(place.rows, [
          [0, 0, 200, 50],
          [0, 50, 200, 50],
        ]);
      });
  });
