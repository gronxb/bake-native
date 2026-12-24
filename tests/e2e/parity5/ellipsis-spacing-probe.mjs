// Is there letter spacing behind the "…" of a cut text? It cannot be seen there, but it takes room from the letters.
//   node tests/e2e/parity5/ellipsis-spacing-probe.mjs     one JSON line for each cut and sign, then "ok" or "no answer"
//
// The same line of "n" is cut in boxes of 100 to 200 px. The letters that are left are counted in the picture and
// compared with the most letters that fit in front of a sign with and without letter spacing.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

const SPACING = 6;
const SCALE = 2;
const LINE = 48;
const WIDTHS = Array.from({ length: 101 }, (_, i) => 100 + i);
const sans = readFileSync(new URL('./fonts/BakeParitySans-Regular.ttf', import.meta.url)).toString('base64');
const style = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Sans; src: url(data:font/ttf;base64,${sans}); }
@font-face { font-family: Ascii; src: url(data:font/ttf;base64,${sans}); unicode-range: U+0-7F; }
body { margin: 0; background: #fff; }
div { position: absolute; left: 0; font-size: 24px; line-height: ${LINE}px; height: ${LINE}px; overflow: hidden; }
.over { white-space: nowrap; text-overflow: ellipsis; }
.clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow-wrap: anywhere; }
</style>`;

const browser = await chromium.launch({ args: chromiumArgs(SCALE) });
let open = 0;
try {
  const page = await browser.newPage({ viewport: { width: 240, height: 51 * LINE }, deviceScaleFactor: SCALE });
  for (const cut of ['over', 'clamp']) {
    for (const [font, sign] of [
      ['Sans', '…'],
      ['Ascii', '...'],
    ]) {
      let advances;
      const groups = [];
      // Half of the boxes in each picture.
      for (const some of [WIDTHS.slice(0, 50), WIDTHS.slice(50)]) {
        const boxes = some.map(
          (width, i) =>
            `<div class="${cut}" style="top:${i * LINE}px;width:${width}px;font-family:${font};letter-spacing:${SPACING}px">${'n'.repeat(30)}</div>`,
        );
        await page.setContent(style + boxes.join(''));
        advances = await page.evaluate(async () => {
          for (const face of document.fonts) await face.load();
          const context = new OffscreenCanvas(1, 1).getContext('2d');
          context.font = '24px Sans';
          return Object.fromEntries(['n', '…', '...'].map((text) => [text, context.measureText(text).width]));
        });
        const picture = (await page.screenshot()).toString('base64');
        // The columns with ink in each box: one group for each "n", three for the sign.
        const counted = await page.evaluate(
          async ([data64, count, line]) => {
            const image = new Image();
            image.src = `data:image/png;base64,${data64}`;
            await image.decode();
            const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
            context.drawImage(image, 0, 0);
            return Array.from({ length: count }, (_, at) => {
              const { data, width, height } = context.getImageData(0, at * line, image.width, line);
              let found = 0;
              let before = false;
              for (let x = 0; x < width; x++) {
                let ink = false;
                for (let y = 0; y < height; y++) ink ||= data[(y * width + x) * 4] < 128;
                if (ink && !before) found++;
                before = ink;
              }
              return found;
            });
          },
          [picture, some.length, LINE * SCALE],
        );
        groups.push(...counted);
      }
      const letter = advances.n + SPACING;
      const fits = (width, room) => Math.floor((width - room + 1 / 64) / letter);
      const spaces = sign.length * SPACING;
      const wrong = { 'not spaced': 0, spaced: 0 };
      let differ = 0;
      WIDTHS.forEach((width, i) => {
        const [without, withSpace] = [fits(width, advances[sign]), fits(width, advances[sign] + spaces)];
        if (groups[i] - 3 !== without) wrong['not spaced']++;
        if (groups[i] - 3 !== withSpace) wrong.spaced++;
        if (without !== withSpace) differ++;
      });
      const answer = Object.keys(wrong).find((name) => wrong[name] === 0) ?? 'no answer';
      if (answer === 'no answer' || differ === 0) open++;
      const row = { chromium: browser.version(), cut, sign, answer, widths: WIDTHS.length, differ, wrong, advances };
      console.log(JSON.stringify(row));
      if (answer === 'no answer') console.log(JSON.stringify({ letters: groups.map((count) => count - 3) }));
    }
  }
} finally {
  await browser.close();
}
console.log(open ? `without an answer: ${open}` : 'ok: every row has an answer');
process.exitCode = open ? 1 : 0;
