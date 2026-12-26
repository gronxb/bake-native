// Where Chromium puts the rows of a scroll box with padding and a border, and where it scrolls to. Writes padding.json.
// Usage: node docs/design/list-place/measure-padding.mjs
// `start` is as in measure.mjs: `inverted` has its first row at the bottom, `end` (stickyToBottom) its last.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(new URL('../../../tests/e2e/package.json', import.meta.url))('playwright');
const ABOUT =
  'A box of 200x150 in a parent 400 wide, with rows of 50. `padding` is top, right, bottom, left. After each step: `offset` from the start of the content, `content` and `viewport` along the list, `fromEnd` what is left to scroll, and `rows` as x, y, width, height from the outer corner of the box. `row` scrolls that row to the upper edge (the left one in a row, the lower one if inverted). `add` puts rows behind the last one, `heights` changes rows. `height` is that of the box, where it is not 150, and a step with `height` and `padding` changes both at once.';
const four = [10, 20, 30, 40];
const none = [0, 0, 0, 0];
// The home indicator, which a keyboard covers.
const home = [0, 0, 34, 0];
const plain = { border: 2, padding: four, count: 10, show: [0, 9] };
const cases = [
  ['no padding and no border', { border: 0, padding: none, steps: [{ row: 5 }, { to: 'end' }] }],
  ['a border', { padding: none, steps: [{ row: 5 }, { to: 'end' }] }],
  ['padding', { border: 0, steps: [{ row: 5 }, { to: 'end' }] }],
  ['padding and a border', { steps: [{ row: 0 }, { row: 5 }, { row: 9 }, { to: 'end' }] }],
  ['padding in percent', { padding: ['5%', '2.5%', '7.5%', '10%'], steps: [{ to: 'end' }] }],
  [
    'the last row ends at the lower edge, the padding is still below',
    { steps: [{ to: 364 }, { to: 370 }, { to: 371 }] },
  ],
  ['inverted', { start: 'inverted', steps: [{ row: 5 }, { to: 0 }, { to: 'end' }] }],
  ['short', { count: 1, show: [0], steps: [] }],
  ['short, at the end', { count: 1, show: [0], alignToEnd: true, steps: [] }],
  ['short, inverted', { count: 1, show: [0], start: 'inverted', steps: [] }],
  ['short, only the padding makes it scroll', { count: 3, show: [0, 2], alignToEnd: true, steps: [{ to: 'end' }] }],
  ['no rows', { count: 0, show: [], steps: [{ to: 'end' }] }],
  [
    'no rows, the padding is larger than the box',
    { count: 0, show: [], padding: [100, 0, 100, 0], steps: [{ to: 'end' }] },
  ],
  ['more padding while scrolled', { steps: [{ to: 200 }, { padding: [60, 20, 30, 40] }] }],
  ['less padding at the end of the scroll', { steps: [{ to: 'end' }, { padding: none }] }],
  ['more padding below, at the end', { steps: [{ to: 'end' }, { padding: [10, 20, 80, 40] }] }],
  ['follows its end, more padding below', { start: 'end', steps: [{ padding: [10, 20, 80, 40] }, { padding: none }] }],
  ['follows its end, rows come', { start: 'end', steps: [{ add: 2 }] }],
  ['follows its end, the last row grows', { start: 'end', steps: [{ heights: { 9: 90 } }] }],
  ['not at its end, more padding below', { start: 'end', steps: [{ to: 200 }, { padding: [10, 20, 80, 40] }] }],
  ['not at its end, a column, more padding below', { steps: [{ to: 200 }, { padding: [10, 20, 80, 40] }] }],
  [
    'the box gets shorter and loses its padding below, at the end',
    { border: 0, padding: home, steps: [{ to: 'end' }, { height: 100, padding: none }] },
  ],
  [
    'the box gets higher and gets padding below, at the end',
    { border: 0, padding: none, height: 100, steps: [{ to: 'end' }, { height: 150, padding: home }] },
  ],
  [
    'the box and its padding below change with a border, at the end',
    {
      padding: home,
      steps: [{ to: 'end' }, { height: 100, padding: none }, { to: 'end' }, { height: 150, padding: home }],
    },
  ],
  [
    'follows its end, the box and its padding below change',
    {
      start: 'end',
      padding: home,
      steps: [
        { height: 100, padding: none },
        { height: 150, padding: home },
      ],
    },
  ],
  ['a row above gets its height', { steps: [{ to: 200 }, { heights: { 1: 80 } }] }],
  ['a row below gets its height', { steps: [{ to: 200 }, { heights: { 7: 80 } }, { to: 'end' }] }],
  ['a sticky row', { sticky: 0, steps: [{ to: 5 }, { to: 100 }, { to: 'end' }] }],
  [
    'a sticky row in the middle',
    { sticky: 4, show: [4], steps: [{ to: 199 }, { to: 201 }, { to: 211 }, { to: 'end' }] },
  ],
  ['right to left, padding at the inline start', { rtl: true, padding: 'inline-start', steps: [{ to: 'end' }] }],
  ['a row of rows', { across: true, steps: [{ row: 5 }, { to: 'end' }] }],
  ['a row of rows, no padding', { across: true, padding: none, steps: [{ row: 5 }, { to: 'end' }] }],
  ['a row of rows, padding at the inline start', { across: true, padding: 'inline-start', steps: [{ to: 'end' }] }],
  [
    'a row of rows, right to left, padding at the inline start',
    { across: true, rtl: true, padding: 'inline-start', steps: [{ row: 5 }, { to: 'end' }] },
  ],
].map(([name, c]) => ({ name, start: 'top', ...plain, ...c }));

const browser = await chromium.launch();
const page = await browser.newPage();
const measure = (c) =>
  page.evaluate(async (c) => {
    const tick = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    const reverse = c.start !== 'top';
    const direction = (c.across ? 'row' : 'column') + (reverse ? '-reverse' : '');
    document.body.style.cssText = 'margin:0;width:400px';
    document.body.innerHTML = `<div dir="${c.rtl ? 'rtl' : 'ltr'}" style="position:relative;display:flex;flex-direction:${direction};box-sizing:border-box;width:200px;height:${c.height ?? 150}px;border:${c.border}px solid;overflow:auto;scrollbar-width:none"></div>`;
    const list = document.body.firstChild;
    const pad = (padding) => {
      const px = (value) => (typeof value === 'number' ? value + 'px' : value);
      if (padding === 'inline-start') list.style.paddingInlineStart = '40px';
      else list.style.padding = padding.map(px).join(' ');
    };
    const size = c.across ? 'width' : 'height';
    const row = () => Object.assign(document.createElement('div'), { style: `flex:none;${size}:50px` });
    const nodes = Array.from({ length: c.count }, row);
    if (c.sticky !== undefined) nodes[c.sticky].style.cssText += ';position:sticky;top:0';
    if (c.alignToEnd) nodes[0].style.marginTop = 'auto';
    pad(c.padding);
    // In a `column-reverse` the document starts at the bottom, where the last row of an `end` list is.
    list.append(...(c.start === 'end' ? nodes.toReversed() : nodes));
    const highest = () => (c.across ? list.scrollWidth - list.clientWidth : list.scrollHeight - list.clientHeight);
    const sign = c.across && c.rtl ? -1 : 1;
    const offset = () => (c.across ? list.scrollLeft * sign || 0 : list.scrollTop + (reverse ? highest() : 0));
    const scroll = (to) => {
      if (c.across) list.scrollLeft = to * sign;
      else list.scrollTop = to - (reverse ? highest() : 0);
    };
    const state = async () => {
      await tick();
      await tick();
      const box = list.getBoundingClientRect();
      const rows = c.show.map((i) => {
        const { x, y, width, height } = nodes[i].getBoundingClientRect();
        return [x - box.x, y - box.y, width, height];
      });
      const content = c.across ? list.scrollWidth : list.scrollHeight;
      const viewport = c.across ? list.clientWidth : list.clientHeight;
      return { offset: offset(), content, viewport, fromEnd: highest() - offset(), rows };
    };
    const expected = [await state()];
    for (const step of c.steps) {
      if (step.to !== undefined) scroll(step.to === 'end' ? highest() : step.to);
      if (step.row !== undefined) {
        const edge = c.start === 'inverted' ? 'end' : 'start';
        nodes[step.row].scrollIntoView(c.across ? { inline: edge, block: 'nearest' } : { block: edge });
      }
      if (step.height) list.style.height = step.height + 'px';
      if (step.padding) pad(step.padding);
      for (const [i, height] of Object.entries(step.heights ?? {})) nodes[i].style.height = height + 'px';
      for (let i = 0; i < (step.add ?? 0); i++) {
        nodes.push(row());
        if (c.start === 'end') list.prepend(nodes.at(-1));
        else list.append(nodes.at(-1));
      }
      expected.push(await state());
    }
    return expected;
  }, c);
const measured = [];
for (const c of cases) {
  const { steps, ...data } = c;
  const [first, ...rest] = await measure(c);
  measured.push({ ...data, at: first, steps: steps.map((step, i) => ({ ...step, at: rest[i] })) });
}
writeFileSync(
  fileURLToPath(new URL('padding.json', import.meta.url)),
  `{\n  "about": ${JSON.stringify(ABOUT)},\n  "chromium": "${browser.version()}",\n  "cases": [\n${measured.map((c) => '    ' + JSON.stringify(c)).join(',\n')}\n  ]\n}\n`,
);
await browser.close();
