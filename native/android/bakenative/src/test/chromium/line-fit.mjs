// How much wider than its box may a line be? Chromium keeps a line up to 1/64 device px wider and breaks one that is 2/64
// wider. Prints that for 400 lines, writes Chromium's lines of the 6,000 texts of `LineOneStepWiderThanItsBoxTest` to
// ../resources/line-fit-chromium.txt, and prints the texts that have another number at another scale.
// Run: PW=<path of playwright> node line-fit.mjs. Each scale is a real one: with Playwright's `deviceScaleFactor`
// Chromium lays out in CSS px.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PW);
const font = readFileSync(new URL('../../../../../../packages/core/fonts/Geist-Variable.ttf', import.meta.url));
const word = (k) => {
  let rest = (k * 7919) % 160_000;
  let text = '';
  for (let i = 0; i < 4; i++) {
    text += 'bdgkmnpsvz'[(rest % 20) >> 1] + 'ae'[rest % 2];
    rest = Math.floor(rest / 20);
  }
  return text + ['', 'n', 'ns'][k % 3];
};
const textOf = (row) =>
  [`R${String(row).padStart(4, '0')}`, ...Array.from({ length: 4 + (row % 6) }, (_, i) => word(row * 9 + i))].join(' ');
const texts = Array.from({ length: 6000 }, (_, i) => textOf(100 + i));

async function measure(scale) {
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${scale}`] });
  const page = await (await browser.newContext({ viewport: null })).newPage();
  await page.setContent(`<style>@font-face { font-family: F; src: url(data:font/ttf;base64,${font.toString('base64')}) }
    body { font: 15px/20px F; margin: 0 } #box { width: 280px } #line { white-space: pre }</style>
    <div id="box"></div><span id="line"></span>`);
  await page.evaluate(() => document.fonts.load('15px F'));
  const result = await page.evaluate(
    ({ texts, scale }) => {
      const box = document.getElementById('box');
      const line = document.getElementById('line');
      const lines = texts.map((text) => {
        box.textContent = text;
        return Math.round(box.getBoundingClientRect().height / 20);
      });
      // The first four words of 400 texts, in a box that is 0 to 2 steps narrower than the first three.
      const kept = [0, 0, 0];
      for (const text of texts.slice(0, 400)) {
        const words = text.split(' ');
        const first = words.slice(0, 3).join(' ');
        line.textContent = first;
        const steps = Math.round(line.getBoundingClientRect().width * scale * 64);
        box.textContent = `${first} ${words[3]}`;
        const last = document.createRange();
        last.setStart(box.firstChild, first.length - 1);
        last.setEnd(box.firstChild, first.length);
        for (const less of kept.keys()) {
          // A quarter of a step, so that the rounding of the CSS width does not matter.
          box.style.width = `${(steps - less + 0.25) / 64 / scale}px`;
          if (last.getBoundingClientRect().top - box.getBoundingClientRect().top < 15) kept[less]++;
        }
      }
      return { ratio: devicePixelRatio, lines, kept };
    },
    { texts, scale },
  );
  const version = browser.version();
  await browser.close();
  return { ...result, version };
}

const all = await Promise.all([1, 2, 2.625, 3].map(measure));
const [{ lines, version }] = all;
console.log(`Chromium ${version}, ${process.platform}`);
for (const { ratio, lines: here, kept } of all) {
  const other = here.flatMap((n, i) => (n === lines[i] ? [] : [`R${100 + i}: ${n}, not ${lines[i]}`]));
  console.log(
    `scale ${ratio}: of 400 lines kept when 0, 1 and 2 steps too wide: ${kept.join(', ')}; ` +
      `${here.reduce((a, b) => a + b)} lines; other than at 1: ${other.join('; ') || 'none'}`,
  );
}
writeFileSync(new URL('../resources/line-fit-chromium.txt', import.meta.url), lines.join('').replace(/.{100}/g, '$&\n'));
