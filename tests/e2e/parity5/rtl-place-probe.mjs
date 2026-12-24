// The numbers of Chromium for RtlTextWidthTest (#1086): widths, places and lines of right-to-left words.
//   node tests/e2e/parity5/rtl-place-probe.mjs     one JSON line for each text
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const font = (name) => readFileSync(new URL(`./fonts/${name}.ttf`, import.meta.url)).toString('base64');
const face = (family, file, range) =>
  `@font-face { font-family: ${family}; src: url(data:font/ttf;base64,${font(file)}); unicode-range: ${range}; }`;
const html = `<!doctype html><meta charset="utf-8"><style>
${face('Two', 'BakeParitySans-Regular', 'U+0-7F')}
${face('Two', 'BakeParityHebrew-Regular', 'U+590-5FF, U+200E')}
${face('Two', 'BakeParityArabic-Regular', 'U+600-6FF')}
div { font: 40px Two; width: max-content; white-space: pre; }
</style><div></div>`;
// [text, letter-spacing, box width]
const cases = [
  ['هرب', 0],
  ['بره', 0],
  ['פבי', 0],
  ['פבי', 2],
  ['יבס', 0],
  ['\u200Eפבי H', 0],
  ['\u200Eפבי ', 0],
  ['\u200Eפבי H', 2],
  ['H', 0],
  ['هرب هرب', 0],
  ['هرب هرب', 0, 100],
];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(html);
  const read = await page.evaluate(async (all) => {
    for (const one of document.fonts) await one.load();
    const div = document.querySelector('div');
    return all.map(([text, spacing, box]) => {
      div.textContent = text;
      div.style.letterSpacing = `${spacing}px`;
      div.style.width = box ? `${box}px` : '';
      div.style.whiteSpace = box ? 'normal' : '';
      div.style.lineHeight = '50px';
      const { width, height } = div.getBoundingClientRect();
      return { text, spacing, box, width, lines: height / 50 };
    });
  }, cases);
  console.log(`Chromium ${browser.version()}, 40 px`);
  for (const one of read) console.log(JSON.stringify(one));
} finally {
  await browser.close();
}
