// What Chromium keeps in place when rows of a scroll box come or go. Writes cases.json, and zero.json for rows
// that are 0 high. The tests of every List engine read both. Usage: node docs/design/list-place/measure.mjs
// A list that starts at its top is a column. A list that starts at its end is a `column-reverse`:
// `inverted` has its first row at the bottom, `end` (stickyToBottom) its last.
//
// The histories with `pixels` in goals.json, measured by hand in Chromium 159.0.8154.6 in the same boxes. All 20
// at 1, 1.5, 2, 2.625 and 3 device pixels for each px: the screen changes none of them. An offset becomes a whole
// px, and half a px goes up. A closed row at 240 at the lower edge of a `column-reverse` opens to 30:
//   asked 240.3333: 240, and it stays    asked 240.5, 240.6667 or 241: 241, then 271
// A host that can stand at 240.5 stays there, which goals.json keeps: the one place where it is not as Chromium.
// A row that the lower edge cuts by 1 px (asked 279) and that grows by 20 has its lower edge held when it is an
// empty box (299), and its upper one when it is full of text (279). goals.json has 279 for an exact offset.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(new URL('../../../tests/e2e/package.json', import.meta.url))('playwright');
const VIEWPORT = 200;
const same = Array.from({ length: 30 }, () => 50);
const mixed = Array.from({ length: 30 }, (_, i) => 30 + ((i * 37) % 90));

// `edits` is [at, removed, added, ...] in old rows, `added` the heights of the new rows in order,
// `changed` new heights of old rows. `offset` is the distance from the top of the content. `keep` is the
// first visible row from the start that is still there, as [old, new]: [-1, -1] for none, [-2, -2] at the start.
// A row that is 0 high is not visible.
// With `text` a row is as high as its lines of 10 px, and Chromium keeps the line that is in view.
const top = [
  ['2 rows at the front', { edits: [0, 0, 2] }],
  ['2 rows behind the first row', { edits: [1, 0, 2] }],
  ['2 rows behind the first row, different heights', { rows: mixed, edits: [1, 0, 2], added: [40, 65] }],
  ['2 rows removed above', { offset: 325, edits: [1, 2, 0] }],
  ['2 rows removed above, different heights', { rows: mixed, offset: 425, edits: [1, 2, 0] }],
  ['as many rows in as out above, other heights', { edits: [1, 2, 2], added: [90, 90] }],
  ['two places above', { offset: 525, edits: [1, 0, 2, 5, 2, 0] }],
  ['the first visible row moves to the front', { edits: [0, 0, 1, 4, 1, 0] }],
  ['the first visible row leaves', { edits: [4, 1, 0] }],
  ['all visible rows are replaced, 2 rows at the front', { edits: [0, 0, 2, 4, 5, 5] }],
  ['all visible rows leave', { edits: [4, 5, 0] }],
  ['all rows are replaced', { edits: [0, 30, 30] }],
  ['2 rows between visible rows', { edits: [6, 0, 2] }],
  ['2 rows between visible rows, different heights', { edits: [6, 0, 2], added: [40, 65] }],
  ['2 rows below', { edits: [20, 0, 2] }],
  ['a row above grows, 2 rows at the front', { edits: [0, 0, 2], changed: { 3: 110 } }],
  ['the first visible row grows', { edits: [], changed: { 4: 110 } }],
  ['first row in view, 2 rows behind it', { offset: 20, edits: [1, 0, 2] }],
  ['at the start, 2 rows at the front', { offset: 0, edits: [0, 0, 2] }],
  ['at the start, 2 rows behind the first row', { offset: 0, edits: [1, 0, 2] }],
  ['removed above until the content is short', { offset: 1300, edits: [0, 27, 0] }],
];
// Written for `inverted`: row 0 is the newest, at the bottom. `end` is the same list with its rows turned round.
const end = [
  ['at the start, 2 newest rows', { offset: 1300, edits: [0, 0, 2] }],
  ['at the start, 2 oldest rows', { offset: 1300, edits: [30, 0, 2] }],
  ['2 newest rows', { offset: 875, edits: [0, 0, 2] }],
  ['2 oldest rows', { offset: 875, edits: [30, 0, 2] }],
  ['2 rows between visible rows', { offset: 875, edits: [11, 0, 2] }],
  ['the lowest visible row leaves', { offset: 875, edits: [8, 1, 0] }],
  ['the highest visible row leaves', { offset: 875, edits: [12, 1, 0] }],
  ['a row below leaves', { offset: 875, edits: [3, 1, 0] }],
  ['at the very top, 2 oldest rows', { offset: 0, edits: [30, 0, 2] }],
  ['at the very top, 2 newest rows', { offset: 0, edits: [0, 0, 2] }],
  ['at the very top, 2 rows behind the fixed top row', { offset: 0, edits: [29, 0, 2] }],
  [
    'at the very top, 2 rows behind the fixed top row, which gets shorter',
    { offset: 0, edits: [29, 0, 2], changed: { 29: 20 } },
  ],
  ['at the very top, 2 rows added and the fixed top row leaves', { offset: 0, edits: [29, 1, 2] }],
  ['top row half in view, 2 rows behind it', { offset: 25, edits: [29, 0, 2] }],
  ['at the start, 2 newest rows, different heights', { offset: 1300, edits: [0, 0, 2], added: [40, 65] }],
  ['2 rows between visible rows, different heights', { offset: 875, edits: [11, 0, 2], added: [40, 65] }],
  [
    'at the very top, 2 rows behind the fixed top row, different heights',
    { offset: 0, edits: [29, 0, 2], added: [40, 65] },
  ],
  ['a visible row above the lowest one grows', { offset: 875, edits: [], changed: { 10: 110 } }],
  ['the lowest visible row, cut and full of text, grows', { offset: 875, edits: [], changed: { 8: 110 }, text: true }],
];

// Rows that are 0 high, or become so, or grow again.
const zeros = (from, to = from + 1) => Object.fromEntries(Array.from({ length: to - from }, (_, i) => [from + i, 0]));
const withZeros = (from, to) => same.map((height, i) => zeros(from, to)[i] ?? height);
const zeroTop = [
  ['a row above becomes 0', { edits: [], changed: zeros(1) }],
  ['8 rows above become 0', { offset: 425, edits: [], changed: zeros(0, 8) }],
  ['the first visible row becomes 0', { edits: [], changed: zeros(4) }],
  ['a row below the first visible one becomes 0', { edits: [], changed: zeros(6) }],
  ['a 0 row above grows', { rows: withZeros(1), edits: [], changed: { 1: 50 } }],
  ['a 0 row at the upper edge grows', { rows: withZeros(4), offset: 200, edits: [], changed: { 4: 50 } }],
  [
    'a row inside a run of 0 rows at the upper edge grows',
    { rows: withZeros(4, 7), offset: 200, edits: [], changed: { 5: 50 } },
  ],
  ['a 0 row in view grows', { rows: withZeros(6), edits: [], changed: { 6: 50 } }],
  ['at the start, the first row is 0 and grows', { rows: withZeros(0), offset: 0, edits: [], changed: { 0: 50 } }],
  ['at the start, the first row becomes 0', { offset: 0, edits: [], changed: zeros(0) }],
  ['2 rows of 0 come above', { edits: [1, 0, 2], added: [0, 0] }],
  ['2 rows come above a run of 0 rows', { rows: withZeros(1, 3), offset: 175, edits: [1, 0, 2] }],
  ['a run of 0 rows above leaves', { rows: withZeros(1, 3), offset: 175, edits: [1, 2, 0] }],
  ['the first visible row leaves, and a row comes behind a 0 row', { rows: withZeros(5), edits: [4, 1, 0, 6, 0, 1] }],
];
const zeroEnd = [
  ['a row below becomes 0', { offset: 875, edits: [], changed: zeros(1) }],
  ['a visible row becomes 0', { offset: 875, edits: [], changed: zeros(10) }],
  ['a 0 row below grows', { rows: withZeros(1), offset: 875, edits: [], changed: { 1: 50 } }],
  ['a 0 row at the lower edge grows', { rows: withZeros(4), offset: 1050, edits: [], changed: { 4: 50 } }],
  ['at the start, the newest row is 0 and grows', { rows: withZeros(0), offset: 1250, edits: [], changed: { 0: 50 } }],
  ['a 0 row above the screen grows', { rows: withZeros(25), offset: 875, edits: [], changed: { 25: 50 } }],
  ['2 newest rows of 0', { offset: 875, edits: [0, 0, 2], added: [0, 0] }],
  [
    'the lowest visible row leaves, and a row comes behind a 0 row',
    { rows: withZeros(8), offset: 875, edits: [7, 1, 0, 9, 0, 1] },
  ],
];
// Where `scrollToIndex` ends: the row at the upper edge, in an `inverted` list at the lower one.
const scrolls = [
  ['a 0 row', withZeros(10), 10],
  ['a row inside a run of 0 rows', withZeros(10, 13), 11],
  ['the row behind a run of 0 rows', withZeros(10, 13), 13],
  ['a 0 row at the start', withZeros(0), 0],
  ['a 0 row at the end', withZeros(29), 29],
  ['only 0 rows', withZeros(0, 30), 15],
];

const turned = ({ edits, changed, added, rows, ...rest }) => {
  const parts = [];
  for (let e = 0; e < edits.length; e += 3) parts.unshift([30 - edits[e] - edits[e + 1], edits[e + 1], edits[e + 2]]);
  const heights = changed && Object.fromEntries(Object.entries(changed).map(([row, h]) => [29 - row, h]));
  return { ...rest, edits: parts.flat(), changed: heights, added: added?.toReversed(), rows: rows?.toReversed() };
};
const casesOf = (top, end) =>
  [
    ...top.map(([name, c]) => ({ name, start: 'top', offset: 225, ...c })),
    ...end.map(([name, c]) => ({ name, start: 'inverted', ...c })),
    ...end.map(([name, c]) => ({ name, start: 'end', ...turned(c) })),
  ].map(({ rows = same, added, changed = {}, ...c }) => {
    const count = c.edits.reduce((sum, n, i) => (i % 3 === 2 ? sum + n : sum), 0);
    return { ...c, rows, added: added ?? Array.from({ length: count }, () => 50), changed };
  });

const browser = await chromium.launch();
const page = await browser.newPage();
const measure = (c) =>
  page.evaluate(
    async ([c, viewport]) => {
      const tick = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      document.body.style.margin = 0;
      const reverse = c.start !== 'top';
      document.body.innerHTML = `<div style="display:flex;flex-direction:${reverse ? 'column-reverse' : 'column'};width:300px;height:${viewport}px;overflow:auto;scrollbar-width:none"></div>`;
      const list = document.body.firstChild;
      const row = (height) => {
        const node = document.createElement('div');
        node.style.cssText = 'flex:none;font:8px/10px monospace';
        resize(node, height);
        return node;
      };
      const resize = (node, height) => {
        if (!c.text) node.style.height = height + 'px';
        while (c.text && node.children.length < height / 10) {
          node.append(Object.assign(document.createElement('div'), { textContent: 'text' }));
        }
      };
      let nodes = c.rows.map(row);
      // In a `column-reverse` the document starts at the bottom, where the last row of an `end` list is.
      const inDocument = (rows) => (c.start === 'end' ? rows.toReversed() : rows);
      list.append(...inDocument(nodes));
      const highest = () => list.scrollHeight - list.clientHeight;
      const offset = () => list.scrollTop + (reverse ? highest() : 0);
      list.scrollTop = c.offset - (reverse ? highest() : 0);
      await tick();
      await tick();
      const from = offset();
      const box = list.getBoundingClientRect();
      const visible = nodes.filter((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return bottom > top && bottom > box.top && top < box.bottom;
      });
      const atStart = list.scrollTop === 0;
      const next = [];
      const fresh = c.added.map(row);
      let old = 0;
      for (let e = 0; e < c.edits.length; e += 3) {
        const [at, removed, added] = c.edits.slice(e, e + 3);
        next.push(...nodes.slice(old, at), ...fresh.splice(0, added));
        old = at + removed;
      }
      next.push(...nodes.slice(old));
      for (const [i, height] of Object.entries(c.changed)) resize(nodes[i], height);
      // Rows that stay are never touched.
      for (const node of nodes) if (!next.includes(node)) node.remove();
      inDocument(next).forEach((node, i) => node.isConnected || list.insertBefore(node, list.children[i] ?? null));
      await tick();
      await tick();
      const stays = (c.start === 'end' ? visible.toReversed() : visible).find((node) => node.isConnected);
      const keep = atStart ? [-2, -2] : [nodes.indexOf(stays), next.indexOf(stays)];
      return { from, to: offset(), keep };
    },
    [c, VIEWPORT],
  );
async function measureAll(cases) {
  const measured = [];
  for (const c of cases) {
    const { from, to, keep } = await measure(c);
    if (from !== c.offset) throw new Error(`${c.name}: the list is at ${from}, not at ${c.offset}`);
    const { text, ...data } = c;
    measured.push({ ...data, keep, expected: to });
  }
  return measured;
}
async function measureScrolls() {
  const measured = [];
  for (const start of ['top', 'inverted'])
    for (const [name, rows, index] of scrolls) {
      const expected = await page.evaluate(
        ([start, rows, index, viewport]) => {
          const reverse = start === 'inverted';
          document.body.innerHTML = `<div style="display:flex;flex-direction:${reverse ? 'column-reverse' : 'column'};width:300px;height:${viewport}px;overflow:auto;scrollbar-width:none"></div>`;
          const list = document.body.firstChild;
          for (const height of rows)
            list.append(Object.assign(document.createElement('div'), { style: `flex:none;height:${height}px` }));
          list.children[index].scrollIntoView({ block: reverse ? 'end' : 'start' });
          return list.scrollTop + (reverse ? list.scrollHeight - list.clientHeight : 0);
        },
        [start, rows, index, VIEWPORT],
      );
      measured.push({ name, start, rows, index, expected });
    }
  return measured;
}
function write(name, lists) {
  const parts = Object.entries(lists).map(
    ([key, list]) => `  "${key}": [\n${list.map((c) => '    ' + JSON.stringify(c)).join(',\n')}\n  ]`,
  );
  writeFileSync(
    fileURLToPath(new URL(name, import.meta.url)),
    `{\n  "chromium": "${browser.version()}",\n  "viewport": ${VIEWPORT},\n${parts.join(',\n')}\n}\n`,
  );
}
write('cases.json', { cases: await measureAll(casesOf(top, end)) });
write('zero.json', { cases: await measureAll(casesOf(zeroTop, zeroEnd)), scrolls: await measureScrolls() });
await browser.close();
