// How wide is a line with a Hebrew word in Chromium? The font kerns the word by its letters in their own order.
//   node tests/e2e/parity5/hebrew-width-probe.mjs     one JSON line for each scale, widths in px
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const font = (name) => readFileSync(new URL(`./fonts/${name}.ttf`, import.meta.url)).toString('base64');
const face = (family, file, range) =>
  `@font-face { font-family: ${family}; src: url(data:font/ttf;base64,${font(file)}); unicode-range: ${range}; }`;
const html = `<!doctype html><meta charset="utf-8"><style>
${face('Latin', 'BakeParitySans-Regular', 'U+0-7F')}
${face('Hebrew', 'BakeParityHebrew-Regular', 'U+590-5FF')}
span { position: absolute; font: 40px Latin, Hebrew; white-space: pre; }
</style><span>שלום</span><span style="font-kerning: none">שלום</span><span>HH .HH שלום .H</span>`;

const browser = await chromium.launch();
try {
  for (const scale of [1, 2, 2.625, 3]) {
    const page = await browser.newPage({ deviceScaleFactor: scale });
    await page.setContent(html);
    const [word, wordWithoutKerning, line] = await page.evaluate(async () => {
      for (const one of document.fonts) await one.load();
      return [...document.querySelectorAll('span')].map((span) => span.getBoundingClientRect().width);
    });
    console.log(JSON.stringify({ chromium: browser.version(), scale, word, wordWithoutKerning, line }));
  }
} finally {
  await browser.close();
}
