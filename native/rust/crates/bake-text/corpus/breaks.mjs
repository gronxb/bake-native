// Where Chromium breaks a line beside brackets, quotes, currency signs and other marks, for `tests/breaks.rs`.
// Run in the repository: node native/rust/crates/bake-text/corpus/breaks.mjs > native/rust/crates/bake-text/corpus/breaks.json
//
// Each text stands in a box without width, so each of its break opportunities is a new line. The page is measured without a
// language and with "ko" and "ja": the script stops if they differ.
// - `single`: for each mark, one digit for each two letters around it. 1: a break before the mark. 2: after it. 3: both.
// - `pairs`: for each mark, one digit for each mark after it, both between two "가". 1, 2, 4: before, between, after.
// - `texts`: the UTF-16 offsets where a line starts.
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../../../../tests/e2e/package.json', import.meta.url))('playwright');

const letters = ['가', '漢', 'か', 'a', '1', '😀'];
const marks = [
  ...'()[]{}「」『』【】〈〉《》（）［］｛｝〔〕〖〗“”‘’«»"\'',
  ...',.!?:;、。，．！？：；・…‥/-\u2010–—〜~',
  ...'%％℃°¢‰₩$＄￦¥€£₫+',
  ...'々ヽゝ〃ーっ&·＋×→※①㎡',
  ...'\u2060\uFEFF\u00A0\u202F\u2011',
];
const texts = [
  '가격(부가세 포함)은 ₩1,000원(10%)입니다.',
  '그는 “안녕”이라고 말했다',
  '-₩1,000 할인',
  '가 -₩1,000',
  '1,000원/월',
  '3:1로',
  '약 100%(전체)',
  '(주)회사',
  '[공지]내용',
  '아이폰(iPhone)',
  'iPhone(아이폰)',
  '10~20명',
  '오전·오후',
  '끝!다시',
  '왜?몰라',
  'Q&A를',
  '24/7로',
  '2026-12-26일',
  '$5.00짜리',
  '「東京」（日本）へ',
  '全角（ぜんかく）です。',
  'f(x)를',
  'a.com/b?c=1&d=2',
  '+82-10-1234',
  'v1.0-beta',
  'ab\u200Bcd',
  '가\u0301a',
  'e\u0301가',
  '❤️가',
  '가❤️가',
  '가👍🏽가',
  '👩\u200D👩\u200D👧가',
  '가🇰🇷가',
  '🇰🇷🇯🇵',
];
const around = marks.flatMap((mark) => letters.flatMap((left) => letters.map((right) => left + mark + right)));
const between = marks.flatMap((first) => marks.map((second) => `가${first}${second}가`));
const all = [...around, ...between, ...texts];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const measure = (lang) =>
    page.evaluate(
      ([all, lang]) => {
        document.documentElement.lang = lang;
        document.body.style.cssText = 'margin: 0; font: 16px/20px sans-serif';
        const boxes = all.map((text) => {
          const box = document.createElement('div');
          box.style.cssText = 'width: 0; height: 600px';
          box.textContent = text;
          return box;
        });
        document.body.replaceChildren(...boxes);
        const range = document.createRange();
        return boxes.map((box) => {
          const starts = [];
          const { top } = box.getBoundingClientRect();
          let at = 0;
          let last = null;
          for (const char of box.textContent) {
            const start = at;
            at += char.length;
            // A space hangs at the end of its line.
            if (char === ' ') continue;
            range.setStart(box.firstChild, start);
            range.setEnd(box.firstChild, at);
            const rect = [...range.getClientRects()].at(-1);
            if (!rect) continue;
            const line = Math.round((rect.top - top) / 20);
            if (last !== null && line > last) starts.push(start);
            last = line;
          }
          return starts;
        });
      },
      [all, lang],
    );
  const [found, ...others] = [await measure(''), await measure('ko'), await measure('ja')];
  for (const other of others) {
    const i = all.findIndex((_, i) => String(found[i]) !== String(other[i]));
    if (i >= 0) throw new Error(`${all[i]}: the language counts: ${found[i]} and ${other[i]}`);
  }
  // One bit for each character after the first one.
  const digit = (i) => {
    let at = 0;
    const offsets = [...all[i]].map((char) => (at += char.length)).slice(0, -1);
    return offsets.reduce((sum, offset, bit) => sum + (found[i].includes(offset) ? 1 << bit : 0), 0);
  };
  const rows = (from, length) =>
    marks.map((_, row) => Array.from({ length }, (_, i) => digit(from + row * length + i)).join(''));
  const table = {
    chromium: browser.version(),
    letters,
    marks,
    single: rows(0, letters.length ** 2),
    pairs: rows(around.length, marks.length),
    texts: texts.map((text, i) => [text, found[around.length + between.length + i]]),
  };
  // A character that nobody sees in the file is written as its number.
  const visible = (json) =>
    json.replace(/\p{M}|\p{Cf}|(?! )\p{Zs}|[\u2010\u2011]/gu, (char) => {
      return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    });
  const list = (items) => `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]`;
  const fields = Object.entries(table).map(([name, value]) => {
    const long = ['single', 'pairs', 'texts'].includes(name);
    return `  "${name}": ${long ? list(value) : JSON.stringify(value)}`;
  });
  process.stdout.write(visible(`{\n${fields.join(',\n')}\n}\n`));
} finally {
  await browser.close();
}
