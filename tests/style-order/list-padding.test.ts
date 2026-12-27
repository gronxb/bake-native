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

const list = `<List overscan={5} {...p.list} className={p.className} style={p.style} data={p.data} keyExtractor={(row) => row.id}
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
/** The same declarations for a style sheet. */
const cssOf = (style: object) =>
  Object.entries(style)
    .map(([name, value]) => {
      const own = name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      return `${own}: ${typeof value === 'number' ? value + 'px' : value};`;
    })
    .join(' ');
const rowsOf = (count: number) => Array.from({ length: count }, (_, i) => ({ id: 'r' + i, height: 50 }));

/** Runs the steps of a case on a List. A scroll `to` an offset is one of the reader, to the `end` or a `row` one of the
 * app. The box and its padding come from the `style` of the List, from a `class` of each step, or from one `sheet`
 * that changes without a render of the app. */
async function history([c, listProps, styles, data, from = 'style']: any): Promise<any> {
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
  const sheet = document.head.appendChild(document.createElement('style'));
  let style: any;
  let className = c.padding === 'inline-start' ? 'inline-start' : undefined;
  const dress = (step: number) => {
    if (from === 'style') style = styles[step];
    else {
      style ??= {};
      className = from === 'class' ? 'box' + step : 'box';
      sheet.textContent =
        from === 'class'
          ? styles.map((css: string, i: number) => `.box${i} { ${css} }`).join('')
          : `.box { ${styles[step]} }`;
    }
  };
  dress(0);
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
    if (step.padding) dress(i + 1);
    if (step.heights) data = data.map((row: any, r: number) => ({ ...row, height: step.heights[r] ?? row.height }));
    if (step.add) {
      const from = data.length;
      data = [...data, ...Array.from({ length: step.add }, (_, n) => ({ id: 'r' + (from + n), height: 50 }))];
    }
    if ((step.padding && from !== 'sheet') || step.heights || step.add) render();
    got.push(await look());
  }
  app.end();
  box.remove();
  sheet.remove();
  return got;
}

/** Whether rows fill the viewport of a List whose padding changes from `before` to `after` in a style sheet, before and
 * after the reader scrolls on by 30 px, with what the app hears of that scroll. */
async function filled([listProps, before, after, start]: any): Promise<any> {
  const g = globalThis as any;
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  };
  const sheet = document.head.appendChild(document.createElement('style'));
  sheet.textContent = before;
  const box = document.body.appendChild(document.createElement('div'));
  const app = g.show(box);
  const { plain, ...own } = listProps;
  let event: any = null;
  const extra = plain ? {} : { onScroll: (e: any) => (event = { ...e }) };
  const data = Array.from({ length: 100 }, (_, i) => ({ id: 'r' + i, height: 50 }));
  app.render({ list: { overscan: 0, initialCount: 1, ...own, ...extra }, className: 'box', style: {}, data });
  const node = box.querySelector('[role=list]') as HTMLElement;
  await frames();
  node.scrollTop = start;
  await frames();
  await new Promise((done) => setTimeout(done, 200));
  const isFilled = () => {
    const { top, height } = node.getBoundingClientRect();
    const rows = [...node.querySelectorAll('[data-bake-slot]')].map((row) => row.getBoundingClientRect());
    for (let y = top + 1; y < top + height; y += 10)
      if (!rows.some((row) => row.top <= y && row.bottom >= y)) return false;
    return true;
  };
  const got: any = { start: isFilled() };
  if (after === 'the window') await g.narrow();
  else sheet.textContent = after;
  await frames();
  got.changed = isFilled();
  event = null;
  node.scrollTop = start + 30;
  await frames();
  got.scrolled = isFilled();
  got.heard = plain || (event.contentHeight === node.scrollHeight && event.viewportHeight === node.clientHeight);
  app.end();
  box.remove();
  sheet.remove();
  return got;
}

/** The offset after the padding of a List changed in a style sheet and the app or the reader scrolls at once, before the
 * browser lays the page out by itself. With the first row that is not above the edge of the List, and its place. */
async function afterSwap([listProps, before, after, start, act]: any): Promise<any> {
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  };
  const sheet = document.head.appendChild(document.createElement('style'));
  sheet.textContent = before;
  const box = document.body.appendChild(document.createElement('div'));
  const app = (globalThis as any).show(box);
  const { plain, ...own } = listProps;
  const handle = { current: null as any };
  const data = Array.from({ length: 100 }, (_, i) => ({ id: 'r' + i, height: 50 }));
  const extra = plain ? {} : { ref: handle, onScroll() {} };
  app.render({ list: { overscan: 0, initialCount: 1, ...own, ...extra }, className: 'box', style: {}, data });
  const node = box.querySelector('[role=list]') as HTMLElement;
  await frames();
  node.scrollTop = start;
  await frames();
  await new Promise((done) => setTimeout(done, 200));
  sheet.textContent = after;
  if (act.reader) node.scrollTop += act.reader;
  else handle.current[act.call](act.options);
  await frames();
  const edge = node.getBoundingClientRect().top;
  const rows = [...node.querySelectorAll('[data-testid]')].map((el) => [
    (el as any).dataset.testid,
    el.getBoundingClientRect().top - edge,
  ]);
  rows.sort((a: any, b: any) => a[1] - b[1]);
  const got = [node.scrollTop, ...(rows.find(([, top]: any) => top >= 0) ?? [])];
  app.end();
  box.remove();
  sheet.remove();
  return got;
}

/** Two rows go at the end and as much padding comes below them, in one render. Where the List stands and what it heard. */
async function rowsForPadding([listProps]: any): Promise<any> {
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  };
  const box = document.body.appendChild(document.createElement('div'));
  const app = (globalThis as any).show(box);
  const { plain, ...own } = listProps;
  const heard: number[] = [];
  const extra = plain ? {} : { ref: { current: null }, onScroll: (e: any) => heard.push(e.scrollOffset) };
  const render = (count: number, paddingBottom: number) =>
    app.render({
      list: { ...own, ...extra },
      style: { height: 150, paddingBottom, scrollbarWidth: 'none' },
      data: Array.from({ length: count }, (_, i) => ({ id: 'r' + i, height: 50 })),
    });
  render(12, 0);
  const node = box.querySelector('[role=list]') as HTMLElement;
  await frames();
  node.scrollTop = 420;
  await frames();
  heard.length = 0;
  render(10, 100);
  await frames();
  const got = [node.scrollTop, ...heard.filter((offset) => offset !== 420)];
  app.end();
  box.remove();
  return got;
}

/** How often a new List asks the browser for its own style until it is still. */
async function firstReads([listProps]: any): Promise<any> {
  const real = window.getComputedStyle;
  let count = 0;
  window.getComputedStyle = (el, ...rest) => {
    if (el.getAttribute('role') === 'list') count++;
    return real.call(window, el, ...rest);
  };
  const box = document.body.appendChild(document.createElement('div'));
  const app = (globalThis as any).show(box);
  const { plain, ...own } = listProps;
  const data = Array.from({ length: 100 }, (_, i) => ({ id: 'r' + i, height: 50 }));
  const style = { height: 150.4, paddingTop: 10.3, paddingBottom: 30.6 };
  app.render({ list: { ...own, ...(plain ? {} : { onScroll() {} }) }, style, data });
  for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  window.getComputedStyle = real;
  app.end();
  box.remove();
  return count;
}

/** How often a List asks the browser for its own style in 20 renders, 20 changes of its rows and one long scroll. */
async function reads([listProps]: any): Promise<any> {
  const g = globalThis as any;
  const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  const box = document.body.appendChild(document.createElement('div'));
  const app = g.show(box);
  const { plain, ...own } = listProps;
  const extra = plain ? {} : { onScroll() {} };
  let data = Array.from({ length: 100 }, (_, i) => ({ id: 'r' + i, height: 50 }));
  const render = () =>
    app.render({ list: { ...own, ...extra }, style: { height: 150, paddingTop: 10, paddingBottom: 30 }, data });
  render();
  const node = box.querySelector('[role=list]') as HTMLElement;
  for (let i = 0; i < 4; i++) await frame();
  const real = window.getComputedStyle;
  let count = 0;
  window.getComputedStyle = (el, ...rest) => {
    if (el === node) count++;
    return real.call(window, el, ...rest);
  };
  const during = async (step: (i: number) => void) => {
    count = 0;
    for (let i = 0; i < 20; i++) {
      step(i);
      await frame();
    }
    return count;
  };
  const got = {
    renders: await during(render),
    rows: await during((i) => {
      data = [...data, { id: 'n' + i, height: 50 }];
      render();
    }),
    scroll: await during((i) => (node.scrollTop = 40 * (i + 1))),
  };
  window.getComputedStyle = real;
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
      await page.exposeFunction('narrow', () => page.setViewportSize({ width: 450, height: 600 }));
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

    // A List is no flex container, so its content starts at the upper end, unlike that of a scroll box.
    for (const [kind, props, runs] of kinds)
      for (const c of cases.filter((c) => runs(c) && c.name === 'padding'))
        test(`${kind}: column-reverse changes nothing`, async () => {
          const styles = [styleOf(c), ...c.steps.map((step) => styleOf(c, step))].map((style) => ({
            ...style,
            flexDirection: 'column-reverse',
          }));
          const got = await page.evaluate(history, [c, props, styles, rowsOf(c.count)]);
          assert.deepEqual(
            got.map((state: any) => state.place),
            [c.at, ...c.steps.map((step) => step.at)],
          );
        });

    // The measured numbers do not depend on where the padding comes from.
    for (const from of ['class', 'sheet'] as const)
      for (const [kind, props, runs] of kinds)
        for (const c of cases.filter((c) => runs(c) && c.steps.some((step) => step.padding)))
          test(`${kind}, the padding from a ${from}: ${c.name}`, async () => {
            const own = {
              ...props,
              ...(c.start === 'inverted' && { inverted: true }),
              ...(c.start === 'end' && { stickyToBottom: true }),
              ...(c.alignToEnd && { alignToEnd: true }),
            };
            const styles = [styleOf(c), ...c.steps.map((step) => styleOf(c, step))].map(cssOf);
            const got = await page.evaluate(history, [c, own, styles, rowsOf(c.count), from]);
            assert.deepEqual(
              got.map((state: any) => state.place),
              [c.at, ...c.steps.map((step) => step.at)],
            );
          });

    const tall = '.box { box-sizing: content-box; width: 200px; height: 150px; scrollbar-width: none; ';
    const all = { start: true, changed: true, scrolled: true, heard: true };
    for (const [kind, props] of kinds) {
      test(`${kind}: a fixed height with box-sizing: content-box, more padding below`, async () => {
        const got = await page.evaluate(filled, [props, tall + '}', tall + 'padding-bottom: 900px }', 1000]);
        assert.deepEqual(got, all);
      });

      test(`${kind}: the padding moves from the top to the bottom, with a gap until the reader scrolls`, async () => {
        const [above, below] = ['padding-top: 900px }', 'padding-bottom: 900px }'].map((padding) => tall + padding);
        const got = await page.evaluate(filled, [props, above, below, 2000]);
        // The box and its sizes are as before, so no observer calls. This is the known limit.
        assert.deepEqual(got, { ...all, changed: false });
      });

      test(`${kind}: a narrow window moves the padding from the bottom to the top`, async () => {
        const sheet = `${tall}padding-bottom: 900px } @media (max-width: 500px) { .box { padding: 900px 0 0 } }`;
        await page.setViewportSize({ width: 800, height: 600 });
        const got = await page.evaluate(filled, [props, sheet, 'the window', 2000]);
        assert.deepEqual(got, all);
      });

      const [above, below] = ['padding-top: 100px }', 'padding-bottom: 100px }'].map((padding) => tall + padding);
      test(`${kind}: the first scroll of the reader after the padding moved keeps its whole way`, async () => {
        assert.deepEqual(await page.evaluate(afterSwap, [props, above, below, 2000, { reader: 50 }]), [2050, 'r41', 0]);
        assert.deepEqual(await page.evaluate(afterSwap, [props, below, above, 2000, { reader: 50 }]), [2050, 'r39', 0]);
      });
      if (!(props as any).plain)
        test(`${kind}: a scroll of the app right after the padding changed goes by the new one`, async () => {
          const go = (before: string, after: string, start: number, call: string, options = {}) =>
            page.evaluate(afterSwap, [props, before, after, start, { call, options }]);
          assert.deepEqual(await go(below, above, 0, 'scrollToIndex', { index: 0 }), [100, 'r0', 0]);
          assert.deepEqual(await go(below, above, 1000, 'scrollToIndex', { index: 40 }), [2100, 'r40', 0]);
          assert.deepEqual(await go(above, below, 1000, 'scrollToIndex', { index: 40 }), [2000, 'r40', 0]);
          // 100 rows of 50, and a viewport of 250 with the padding in it.
          assert.deepEqual(await go(tall + '}', below, 1000, 'scrollToEnd'), [4850, 'r97', 0]);
        });

      test(`${kind}: padding that comes as rows go leaves the offset alone`, async () => {
        assert.deepEqual(await page.evaluate(rowsForPadding, [props]), [420]);
      });

      test(`${kind}: a new List reads its padding once`, async () => {
        assert.equal(await page.evaluate(firstReads, [props]), 1);
      });

      test(`${kind}: no render reads the padding, and a scroll reads it once`, async () => {
        const { renders, rows, scroll } = await page.evaluate(reads, [props]);
        assert.deepEqual({ renders, rows }, { renders: 0, rows: 0 });
        assert.ok(scroll >= 1 && scroll <= 3, `${scroll} reads in a scroll of 20 frames`);
      });
    }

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
