import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { countLines, lineCount } from './text-lines.ts';
import { CHROMIUM_ARGS, MEASURE } from './web.ts';

test.each([
  [
    'mixed font sizes',
    [
      [0, 24],
      [10, 22],
    ],
    1,
  ],
  [
    'an icon between two text runs',
    [
      [3, 17],
      [3, 17],
    ],
    1,
  ],
  [
    'superscript',
    [
      [5, 21],
      [2, 10],
    ],
    1,
  ],
  [
    'two lines at small line height',
    [
      [0, 16],
      [8, 24],
    ],
    2,
  ],
  [
    'right-to-left fragments',
    [
      [18, 30],
      [0, 12],
      [2, 11],
    ],
    2,
  ],
] as const)('%s uses line boxes, not fragment count', (_, fragments, count) => {
  expect(lineCount(fragments)).toBe(count);
});
test('a fragment without height is an error', () => {
  expect(() => lineCount([[4, 4]])).toThrow(/height/);
});

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch({ args: CHROMIUM_ARGS });
  page = await browser.newPage({ viewport: { width: 600, height: 800 } });
});
afterAll(() => browser?.close());

const CSS = 'body { margin: 0; font: 16px/20px monospace } p, div { margin: 0 }';
async function capture(html: string, css = '') {
  await page.setContent(`<style>${CSS}${css}</style><div id="root">${html}</div>`);
  const { nodes } = await page.evaluate(MEASURE);
  countLines(nodes);
  return new Map(nodes.map((n) => [n.path, n]));
}
const lines = async (html: string, css?: string) =>
  [...(await capture(html, css)).values()].map((n) => n.anonymousLines ?? n.lines);

// 16px monospace is under 10px a character: a 100px box holds 10.
test.each([
  ['a paragraph counts the lines its text and inline children share', '<p>aaaa <b>bbbb</b> cccc dddd</p>', [2, 1]],
  ['an inline box counts the lines it is on, once each', '<p>aaaaaa <b>bbb <i>cc</i> dddddd eeeeee</b></p>', [3, 3, 1]],
  ['a paragraph without text of its own has no count', '<p><b>aa</b> <i>bb</i></p>', [null, 1, 1]],
  ['a line that holds only an inline-block is a line', '<p>aaaaaaaa <u>bbbbbbbb</u></p>', [2, 1]],
  ['a line break ends a line and a second one leaves a blank line', '<p>a<br><br>b</p>', [3, null, null]],
  ['text beside a block is an anonymous box', '<div>aaaaaaaa bbbbbbbb<div>c</div></div>', [[2], 1]],
  ['text beside a flex item is an anonymous box', '<div class="flex">aaaa<b>b</b>cccc</div>', [[1, 1], 1]],
  [
    'a clamp hides lines, and an inline box on them has none',
    '<p class="clamp">aaaaaaaa bbbbbbbb <b>cccc</b></p>',
    [2, null],
  ],
  ['an absolute child is not on a line', '<p>aa<b class="abs">b</b></p>', [1, 1]],
])('%s', async (_, html, want) => {
  const css =
    'p, div div, .flex { width: 100px } #root > div { width: 100px } .flex { display: flex } u { display: inline-block; height: 60px }' +
    '.clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden } .abs { position: absolute; top: 90px }';
  expect(await lines(html, css)).toEqual(want);
});
test('a hidden element and a clipped one draw no line', async () => {
  const css = '.sr { position: absolute; width: 1px; height: 1px; overflow: hidden }';
  expect(await lines('<p class="sr">aa</p><p style="display: none">bb</p>', css)).toEqual([0, 0]);
});

const LONG = 'one two three four five six seven eight nine ten eleven twelve';
const EDITOR =
  "import './index.css';\nimport { useState } from 'react';\n// Unified Codex Relay router\nexport type RelayScreen = 'pair' | 'chat';\nexport default function App() {\n  const [screen, setScreen] = useState('pair');\n  return renderScreen(screen, setScreen);\n}";
test('the archived editor field has 8 lines', async () => {
  expect(EDITOR).toHaveLength(252);
  const node = (
    await capture('<textarea style="width: 332px; height: 648px; font: 12px/18px sans-serif"></textarea>')
  ).get('0')!;
  expect(node.field).toEqual({ shows: 'none', text: '' });
  expect(node.lines).toBe(null);
  const html = `<textarea style="width: 332px; height: 648px; font: 12px/18px sans-serif">${EDITOR}</textarea>`;
  expect((await capture(html)).get('0')).toMatchObject({ lines: 8, field: { shows: 'value', text: EDITOR } });
});

// Chromium's own count: a field sized by its content (`field-sizing`) is as tall as its lines.
test.each([
  ['wrapped text', LONG, '', ''],
  ['a placeholder', '', LONG, ''],
  ['a placeholder in its own font', '', LONG, '::placeholder { font-size: 24px; letter-spacing: 2px }'],
  ['blank lines', 'a\n\nb', '', ''],
  ['a final line break', 'a\n', '', ''],
  ['only a line break', '\n', '', ''],
  ['a word wider than the field', 'Donaudampfschifffahrtsgesellschaft and more', '', ''],
  ['right-to-left text', 'שלום עולם זה טקסט ארוך שנשבר לכמה שורות בתוך השדה', '', 'textarea { direction: rtl }'],
  [
    'a scrollbar that takes width',
    LONG.repeat(3),
    '',
    'textarea { overflow-y: scroll } ::-webkit-scrollbar { width: 17px }',
  ],
  ['page rules for every element', LONG, '', '* { letter-spacing: 3px } div { font-size: 40px }'],
  ['text that does not wrap', LONG, '', 'textarea { white-space: pre }'],
])('a textarea with %s has the lines Chromium lays out', async (_, value, placeholder, css) => {
  const widths = [61, 100.5, 143.3, 200, 317.7];
  await page.setContent(
    `<style>${CSS} textarea { font: 16px/20px sans-serif; padding: 3px 7.3px; border: 1.5px solid; resize: none } ::placeholder { line-height: 20px } ${css}</style><div id="root">` +
      ['content-box', 'border-box']
        .flatMap((b) =>
          widths.map((w) => `<textarea style="box-sizing: ${b}; width: ${w}px; height: 50px"></textarea>`),
        )
        .join('') +
      '</div>',
  );
  await page.evaluate(
    ([v, p]) => {
      for (const t of document.querySelectorAll('textarea')) Object.assign(t, { value: v, placeholder: p });
    },
    [value, placeholder],
  );
  const { nodes } = await page.evaluate(MEASURE);
  countLines(nodes);
  const want = await page.evaluate(() =>
    [...document.querySelectorAll('textarea')].map((t) => {
      t.style.setProperty('field-sizing', 'content');
      t.style.height = 'auto';
      const st = getComputedStyle(t);
      return (t.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom)) / 20;
    }),
  );
  expect(nodes.map((n) => n.lines)).toEqual(want.map(Math.round));
});
test('an input has one line of its value or placeholder, and measuring leaves the page alone', async () => {
  const nodes = await capture('<input value="a b"><input placeholder="p"><input><input type="checkbox">');
  expect([...nodes.values()].map((n) => [n.field?.shows, n.field?.text, n.lines])).toEqual([
    ['value', 'a b', 1],
    ['placeholder', 'p', 1],
    ['none', '', null],
    [undefined, undefined, null],
  ]);
});
