// How many letters does Chromium keep in front of the "…" in the boxes of Android's TextCutWidthTest (#1012)?
//   node tests/e2e/parity5/cut-width-probe.mjs     one JSON line for each row, then "ok" or "no answer"
//
// The cut text is compared, pixel by pixel, with the same text cut by hand, at either end of the Hebrew word, with each
// sign. "off" is the number of values in which the nearest one differs, "next" that of the nearest other one.
// "ranges" has the fonts as in the Android test: no range has a "…". "whole" gives the first font all its characters.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

const [sans, hebrew] = ['Sans', 'Hebrew'].map((name) =>
  readFileSync(new URL(`./fonts/BakeParity${name}-Regular.ttf`, import.meta.url)).toString('base64'),
);
const WIDTHS = [207, 207.5, 220.77, 221];
const WORD = 'שלום';
const LINE = 60;
const SIGNS = { '…': 'Sans', '...': 'Sans', '… of the default font': 'Times New Roman' };
// With a narrow sign the space behind the word can fit too.
const cuts = ['', `${WORD} `];
for (let kept = 1; kept <= WORD.length; kept++) cuts.push(WORD.slice(0, kept), WORD.slice(-kept));
const candidates = [...new Set(cuts)].flatMap((word) =>
  Object.entries(SIGNS).map(([sign, family]) => ({ word, sign, family, text: sign.split(' ')[0] })),
);
const css = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Sans; src: url(data:font/ttf;base64,${sans}); }
@font-face { font-family: ranges; src: url(data:font/ttf;base64,${sans}); unicode-range: U+0-7F; }
@font-face { font-family: ranges; src: url(data:font/ttf;base64,${hebrew}); unicode-range: U+590-5FF; }
@font-face { font-family: whole; src: url(data:font/ttf;base64,${hebrew}); unicode-range: U+590-5FF; }
@font-face { font-family: whole; src: url(data:font/ttf;base64,${sans}); unicode-range: U+0-58F, U+600-FFFF; }
body { margin: 0; background: #fff; }
div { position: absolute; left: 0; font-size: 40px; line-height: ${LINE}px; height: ${LINE}px; white-space: nowrap; overflow: hidden; }
.cut { text-overflow: ellipsis; }
b { display: inline-block; font-weight: inherit; line-height: 0; }
</style>`;

async function measure(scale) {
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  try {
    const page = await browser.newPage({
      viewport: { width: 240, height: (candidates.length + 1) * LINE },
      deviceScaleFactor: scale,
    });
    const rows = [];
    for (const family of ['ranges', 'whole']) {
      for (const width of WIDTHS) {
        const box = (at, html, name = '') =>
          `<div class="${name}" style="top:${at * LINE}px;width:${width}px;font-family:${family}">${html}</div>`;
        const byHand = ({ word, text, family: font }) =>
          `H .H ${word}<b dir="${text === '…' ? 'rtl' : 'ltr'}" style="font-family:'${font}'">${text}</b>`;
        await page.setContent(
          css + box(0, `H .H ${WORD} HHHHHHHH`, 'cut') + candidates.map((one, i) => box(i + 1, byHand(one))).join(''),
        );
        const fonts = await page.evaluate(async () => {
          for (const face of document.fonts) await face.load();
          return [...document.fonts].map((face) => face.status).join();
        });
        if (fonts !== 'loaded,loaded,loaded,loaded,loaded') throw new Error(`fonts: ${fonts}`);
        const picture = (await page.screenshot()).toString('base64');
        const off = await page.evaluate(
          async ([data64, count, line]) => {
            const image = new Image();
            image.src = `data:image/png;base64,${data64}`;
            await image.decode();
            const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
            context.drawImage(image, 0, 0);
            const read = (at) => context.getImageData(0, at * line, image.width, line).data;
            const own = read(0);
            return Array.from({ length: count }, (_, i) => {
              const other = read(i + 1);
              return own.reduce((sum, value, at) => sum + (value === other[at] ? 0 : 1), 0);
            });
          },
          [picture, candidates.length, LINE * scale],
        );
        const all = candidates.map((one, i) => ({ ...one, off: off[i] })).sort((a, b) => a.off - b.off);
        const [best, next] = all;
        rows.push({
          chromium: browser.version(),
          scale,
          fonts: family,
          width,
          answer: best.off * 10 <= next.off && next.off > 0 ? `H .H ${best.word} + ${best.sign}` : 'no answer',
          kept: best.word.trim().length,
          keptEnd: WORD.startsWith(best.word.trim()) ? 'first letters' : 'last letters',
          off: best.off,
          next: next.off,
        });
      }
    }
    return rows;
  } finally {
    await browser.close();
  }
}

const rows = (await Promise.all([1, 2].map(measure))).flat();
for (const row of rows) console.log(JSON.stringify(row));
const open = rows.filter((row) => row.answer === 'no answer').length;
console.log(open ? `no answer: ${open}` : 'ok: every row has an answer');
process.exitCode = open ? 1 : 0;
