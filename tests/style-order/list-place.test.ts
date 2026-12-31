// A <List> in Chromium keeps the place of the reader when its data changes: the components of both renderers,
// on the web views and the styles that an app gets. docs/design/list-place/cases.json has the rule in numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const ROW = 50;
const list = `<List {...p.list} data={p.data} keyExtractor={(row) => row}
  style={{ height: 200, width: 300 }} renderItem={({ item }) => <Row name={item} height={p.list.itemHeight ?? ${ROW}}/>}/>`;
const update = `globalThis.show = (props) => {
  const box = document.body.appendChild(document.createElement('div')), root = createRoot(box), handle = { current: null };
  const list = { ...props.list, ...(props.onScroll && { onScroll() {} }), ...(props.handle && { ref: handle }) };
  const data = (data) => flushSync(() => RENDER({ list, data }));
  data(props.data);
  return { box, handle, data, end: () => { root.unmount(); box.remove(); } };
};`;
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { List, Text, View } from '@bake-native/react';
const Row = ({ name, height }) => <View testID={name} style={{ height }}><Text>{name}</Text></View>;
const App = (p) => ${list};
${update.replace('RENDER(', 'show(root, ')}
const show = (root, props) => root.render(<App {...props}/>);`,
  octane: `import { createRoot, flushSync } from 'octane'; import { List, Text, View } from '@bake-native/octane';
function Row(p) @{ <View testID={p.name} style={{ height: p.height }}><Text>{p.name}</Text></View> }
function App(p) @{ ${list} }
${update.replace('RENDER(', 'root.render(App, ')}`,
};

const rows = Array.from({ length: 60 }, (_, i) => 'r' + i);
// A List with `ref` or `onScroll` has other code on the web than a List with neither.
const KINDS = {
  'a fixed row height': { list: { itemHeight: ROW } },
  'a fixed row height and onScroll': { list: { itemHeight: ROW }, onScroll: true },
  'an estimated row height': { list: { estimatedItemHeight: ROW } },
};
// [what changes, the new rows, the offset before, the offset after, the first row on the screen after]
const CHANGES: [string, string[], number, number, string][] = [
  ['2 rows come at the front', ['n0', 'n1', ...rows], 225, 325, 'r4'],
  ['2 rows come behind the first row', [rows[0], 'n0', 'n1', ...rows.slice(1)], 225, 325, 'r4'],
  ['2 rows above the screen go', [rows[0], ...rows.slice(3)], 325, 225, 'r6'],
  ['2 rows come at the front of a List at its start', ['n0', 'n1', ...rows], 0, 0, 'n0'],
];

for (const name of ['react', 'octane'] as const)
  describe(name, () => {
    let browser: any;
    let page: any;
    beforeAll(async () => {
      browser = await chromium.launch();
      page = await browser.newPage();
      const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
      await page.setContent(`<style>${css} body { margin: 0 }</style><body></body>`);
      await page.addScriptTag({ type: 'module', content: await bundle(name, APPS[name], {}) });
      await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
    });
    afterAll(() => browser?.close());

    test('a sticky List follows the end through composer resizes unless the reader scrolled away', async () => {
      const result = await page.evaluate(async (data: string[]) => {
        const settle = async () => {
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        };
        const errors: string[] = [];
        const onError = (e: ErrorEvent) => errors.push(e.message);
        window.addEventListener('error', onError);
        const app = (globalThis as any).show({ data, list: { itemHeight: 40, stickyToBottom: true } });
        app.box.style.cssText = 'display:flex;flex-direction:column;height:240px';
        const list = app.box.querySelector('[role=list]');
        const composer = app.box.appendChild(document.createElement('textarea'));
        composer.style.cssText = 'flex:none;box-sizing:border-box;height:40px';
        await settle();
        const heights: number[] = [];
        const gaps: number[] = [];
        const offsets: number[] = [];
        for (const pinned of [true, false]) {
          list.scrollTop = pinned ? list.scrollHeight : 400;
          await settle();
          for (const height of [140, 40, null, null]) {
            if (height === null) {
              data = [...data, 'r' + data.length];
              app.data(data);
            } else {
              composer.style.height = height + 'px';
            }
            await settle();
            heights.push(list.clientHeight);
            if (pinned) {
              const last = list.querySelector('[data-testid="' + data.at(-1) + '"]');
              gaps.push(last.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom);
            } else offsets.push(list.scrollTop);
          }
        }
        app.end();
        await settle();
        window.removeEventListener('error', onError);
        return { heights, gaps, offsets, errors };
      }, rows);
      assert.deepEqual(result.heights, [100, 200, 200, 200, 100, 200, 200, 200]);
      assert.deepEqual(result.errors, []);
      assert.deepEqual(result.offsets, [400, 400, 400, 400]);
      assert.ok(result.gaps.every((gap: number) => Math.abs(gap) <= 1), JSON.stringify(result));
    });

    for (const [kind, props] of Object.entries(KINDS)) {
      for (const [change, data, from, to, first] of CHANGES)
        test(`${kind}: ${change}`, async () => {
          const got = await page.evaluate(
            async ([props, data, from]: any) => {
              const frames = async () => {
                for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
              };
              const app = (globalThis as any).show(props);
              const list = app.box.querySelector('[role=list]');
              const look = () => {
                const top = list.getBoundingClientRect().top;
                const seen = [...list.querySelectorAll('[data-testid]')]
                  .map((row: any) => [row.dataset.testid, row.getBoundingClientRect().top - top])
                  .filter(([, y]) => y > -50 && y < 200)
                  .sort((a, b) => a[1] - b[1]);
                return [list.scrollTop, ...seen[0]];
              };
              await frames();
              list.scrollTop = from;
              await frames();
              const before = look();
              app.data(data);
              const now = look();
              await frames();
              const later = look();
              app.end();
              return { before, now, later };
            },
            [{ ...props, data: rows }, data, from],
          );
          assert.equal(got.before[0], from);
          // Also before the next frame is painted.
          assert.deepEqual(got.now, [to, first, first === 'n0' ? 0 : -ROW / 2]);
          assert.deepEqual(got.later, got.now);
        });

      test(`${kind}: an animated scrollToIndex ends at its row when 2 rows come on the way`, async () => {
        const got = await page.evaluate(
          async ([props, data]: any) => {
            const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
            const app = (globalThis as any).show(props);
            const list = app.box.querySelector('[role=list]');
            await wait(50);
            app.handle.current.scrollToIndex({ index: 40, animated: true });
            while (list.scrollTop === 0) await wait(5);
            const onTheWay = list.scrollTop;
            app.data(data);
            for (let last = -1; last !== list.scrollTop; await wait(200)) last = list.scrollTop;
            const end = list.scrollTop;
            app.end();
            return { onTheWay, end };
          },
          [{ ...props, data: rows, handle: true }, ['n0', 'n1', ...rows]],
        );
        assert.ok(got.onTheWay < 40 * ROW, `the data changed at ${got.onTheWay}`);
        assert.equal(got.end, 42 * ROW);
      });
    }
  });
