// Where Chromium breaks a line beside brackets, quotes, currency signs and other marks, for `tests/breaks.rs`.
// Run in the repository: node native/rust/crates/bake-text/corpus/breaks.mjs > native/rust/crates/bake-text/corpus/breaks.json
//
// Each text stands in a box without width, so each of its break opportunities is a new line. The page is measured without a
// language and with "ko" and "ja": the script stops if they differ.
// It does so for each `word-break`. A place that `tests/breaks.rs` leaves out for `break-all` is named there.
// - `single`: for each mark, one digit for each two letters around it. 1: a break before the mark. 2: after it. 3: both.
// - `pairs`: for each mark, one digit for each mark after it, both between two "가". 1, 2, 4: before, between, after.
// - `groups`: one character of each list after the other, the last list first in the order of the digits. The parts of a
//   Hangul syllable, marks that belong to the character before them, hyphens at the start of a word, and spaces that are
//   no " ".
// - `breaks` of the `texts`: the UTF-16 offsets where a line starts.
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../../../../tests/e2e/package.json', import.meta.url))('playwright');

const letters = ['가', '漢', 'か', 'a', '1', '😀'];
const marks = [
  ...'()[]{}「」『』【】〈〉《》（）［］｛｝〔〕〖〗“”‘’«»"\'',
  ...',.!?:;、。，．！？：；・…‥/-\u2010–—〜~',
  ...'%％℃°¢‰₩$＄￦¥€£₫+\u2212±',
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
  '한글 파일(이름).txt'.normalize('NFD'),
  '「한국」은'.normalize('NFD'),
  'ガギ「グ」ゲ'.normalize('NFD'),
  '1️⃣가2️⃣',
  '가①\u20DDa',
  '가🏴󠁧󠁢󠁥󠁮󠁧󠁿🏴󠁧󠁢󠁳󠁣󠁴󠁿a',
  '🏴󠁧󠁢󠁥󠁮󠁧󠁿(가)',
];
// Two of each kind of part: leading consonants, vowels, trailing consonants. Then syllables, and a letter that is no part.
const parts = [...'\u1112\uA960\u115F\u1161\uD7B0\u1160\u11AB\uD7CB하한ㅎ'];
const joined = [...'\u3099\u309A\u302A\u302F\u20E3\u20DD\u0301\u0E31\u093F\u064E\uFE0F'];
const beside = [...letters, ...'().-?'];
const hyphens = [...'-\u2010–'];
const groups = [
  [[...parts, ...beside], parts],
  [parts, beside],
  [beside, joined, ['가', 'a', '(', '.']],
  // At the start of a word a hyphen stays with the letter after it.
  [hyphens, [...'aé1가(']],
  [[...'a가(\u00A0'], hyphens, [...'aé1가(']],
  [[...'가a)'], [...'\u0085\u1680\u2002\u2003\u2007\u2008\u2009\u200A\u2028\u2029\u205F\u3000'], [...'가a(%']],
];
const modes = ['normal', 'keep-all', 'break-all'];
const around = marks.flatMap((mark) => letters.flatMap((left) => letters.map((right) => left + mark + right)));
const between = marks.flatMap((first) => marks.map((second) => `가${first}${second}가`));
const product = (lists) =>
  lists.reduce((texts, list) => texts.flatMap((text) => list.map((char) => text + char)), ['']);
const grouped = groups.map(product);
const all = [...around, ...between, ...grouped.flat(), ...texts];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const measure = (mode, lang) =>
    page.evaluate(
      ([all, mode, lang]) => {
        document.documentElement.lang = lang;
        document.body.style.cssText = 'margin: 0; font: 16px/20px sans-serif; word-break: ' + mode;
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
      [all, mode, lang],
    );
  const breaks = {};
  for (const mode of modes) {
    const [found, ...others] = [await measure(mode, ''), await measure(mode, 'ko'), await measure(mode, 'ja')];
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
    let from = around.length + between.length;
    breaks[mode] = {
      single: rows(0, letters.length ** 2),
      pairs: rows(around.length, marks.length),
      groups: grouped.map((texts) => {
        const digits = texts.map((_, k) => digit(from + k)).join('');
        from += texts.length;
        return digits;
      }),
      texts: texts.map((_, i) => found[from + i]),
    };
  }
  const table = {
    chromium: browser.version(),
    letters,
    marks,
    groups: groups.map((lists) => lists.map((list) => list.join(''))),
    texts,
  };
  // A character that nobody sees in the file, and a part of a syllable, is written as its number.
  const visible = (json) =>
    json.replace(/\p{M}|\p{Cf}|(?! )\p{Zs}|[\u0085\u2010\u2011\u2028\u2029\u1100-\u11FF\uA960-\uA97F\uD7B0-\uD7FF]/gu, (char) => {
      return Array.from(
        { length: char.length },
        (_, i) => `\\u${char.charCodeAt(i).toString(16).padStart(4, '0')}`,
      ).join('');
    });
  const list = (items, space) =>
    `[\n${items.map((item) => `${space}  ${JSON.stringify(item)}`).join(',\n')}\n${space}]`;
  const fields = Object.entries(table).map(([name, value]) => {
    const long = ['groups', 'texts'].includes(name);
    return `  "${name}": ${long ? list(value, '  ') : JSON.stringify(value)}`;
  });
  const places = modes.map((mode) => {
    const lists = Object.entries(breaks[mode]).map(([name, value]) => `      "${name}": ${list(value, '      ')}`);
    return `    "${mode}": {\n${lists.join(',\n')}\n    }`;
  });
  fields.push(`  "breaks": {\n${places.join(',\n')}\n  }`);
  process.stdout.write(visible(`{\n${fields.join(',\n')}\n}\n`));
} finally {
  await browser.close();
}
