// How wide are right-to-left texts in Chromium, and how wide when each word has its letters in reverse order?
//   node tests/e2e/parity5/rtl-width-probe.mjs     one JSON line for each text, then the largest differences
//
// HarfBuzz reverses a right-to-left word that it has to shape from left to right, and then joins and kerns the reversed
// letters. Android's `getRunAdvance(…, isRtl = false)` asks for that. (`unicode-bidi: bidi-override` in Chromium does
// not: it changes no width.) The words are all pairs and triples of the letters of the two texts below.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const SIZE = 40;
const font = (name) => readFileSync(new URL(`./fonts/${name}.ttf`, import.meta.url)).toString('base64');
const face = (family, file, range) =>
  `@font-face { font-family: ${family}; src: url(data:font/ttf;base64,${font(file)}); unicode-range: ${range}; }`;
const ARABIC = 'مرحبا بالعالم، هذه فقرة عربية قصيرة.';
const HEBREW = 'שלום עולם, זוהי פסקה ארוכה שנשברת על פני כמה שורות בתוך כרטיס צר.';
const texts = [
  'مرحبا',
  'عربية',
  ARABIC,
  'HH عربية .H',
  'שלום',
  HEBREW,
  'HH .HH שלום .H',
  'אחד',
  'שניים',
  'חדש',
  'ימין',
];
const letters = (text) => [...new Set(text)].filter((c) => /\p{L}/u.test(c));
const html = `<!doctype html><meta charset="utf-8"><style>
${face('Latin', 'BakeParitySans-Regular', 'U+0-7F')}
${face('Hebrew', 'BakeParityHebrew-Regular', 'U+590-5FF')}
${face('Arabic', 'BakeParityArabic-Regular', 'U+600-6FF')}
span { position: absolute; font: ${SIZE}px Latin, Hebrew, Arabic; white-space: pre; }
</style><span></span>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(html);
  const words = (from) => from.flatMap((a) => from.flatMap((b) => [a + b, ...from.map((c) => a + b + c)]));
  const lists = { texts, arabic: words(letters(ARABIC)), hebrew: words(letters(HEBREW)) };
  const read = await page.evaluate(async (all) => {
    for (const one of document.fonts) await one.load();
    const reversed = (text) => text.replace(/[\u0590-\u06ff]+/g, (word) => [...word].reverse().join(''));
    const span = document.querySelector('span');
    const width = (text) => {
      span.textContent = text;
      return span.getBoundingClientRect().width;
    };
    return Object.fromEntries(
      Object.entries(all).map(([name, list]) => [name, list.map((t) => [t, width(t), width(reversed(t))])]),
    );
  }, lists);
  console.log(`Chromium ${browser.version()}, ${SIZE} px, width / with reversed words / difference`);
  for (const [text, width, reversed] of read.texts) {
    console.log(JSON.stringify({ text, width, reversed, difference: Number((reversed - width).toFixed(2)) }));
  }
  for (const name of ['arabic', 'hebrew']) {
    const sorted = read[name].map(([text, width, reversed]) => ({
      text,
      width,
      reversed,
      difference: reversed - width,
    }));
    sorted.sort((a, b) => a.difference - b.difference);
    console.log(name, sorted.length, 'words, reversed too narrow:', JSON.stringify(sorted[0]));
    console.log(name, sorted.length, 'words, reversed too wide:', JSON.stringify(sorted.at(-1)));
  }
} finally {
  await browser.close();
}
