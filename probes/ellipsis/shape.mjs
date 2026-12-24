// Which sign does Chromium draw for the "…" of a cut text: the one of a "…" on its own, or the one of a "…" beside a
// letter? The parity font has two: 2048 units wide on its own, 2169 units beside a letter.
//   node probes/ellipsis/shape.mjs          one JSON line for each case and scale, then "ok" or what is wrong
//
// Each cut text is compared, pixel by pixel, with every text it could be: each start of the text with a "…" that is
// shaped alone (an inline-block of its own), and each start with a "…" in the same run of text. "off" is the number of
// values in which the nearest one differs. The answer counts only when one side is at most a tenth of the other.
// Control: a "…" that the page itself writes behind a letter has to come out as "beside".
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumArgs } from '../../tests/e2e/parity5/web.ts';

const SCALES = [1, 2, 2.625, 3];
const font = (name) =>
  `url(data:font/ttf;base64,${readFileSync(new URL(`../../tests/e2e/parity5/fonts/${name}`, import.meta.url)).toString('base64')})`;

// 8 px is 21 device px at 2.625x: every box starts on a whole device pixel at every scale.
const WIDTH = 160;
const LINE = 48;
const latin = 'nanbncndnenfnhn';
const hebrew = 'שלוםעולםזוהיפסקה';
const CASES = [
  { name: 'one line, left to right', text: latin, dir: 'ltr', cut: 'one' },
  { name: 'one line, right to left, Hebrew', text: hebrew, dir: 'rtl', cut: 'one' },
  { name: 'one line, right to left, Latin', text: latin, dir: 'rtl', cut: 'one' },
  // Each word fills its line, so the second line starts with the second word.
  { name: 'second of two lines, left to right', text: `nnnnnnnn ${latin}`, dir: 'ltr', cut: 'two', last: latin },
  { name: 'second of two lines, right to left', text: `שלוםעולם ${hebrew}`, dir: 'rtl', cut: 'two', last: hebrew },
  { name: 'control: a "…" in the text', text: 'nanb…', dir: 'ltr', cut: 'none', last: latin, want: 'beside' },
];

const boxes = [];
const add = (box) => boxes.push({ ...box, top: boxes.length * LINE * 2 });
CASES.forEach((one, at) => {
  add({ at, kind: 'drawn', dir: one.dir, className: one.cut, html: one.text, line: one.cut === 'two' ? 1 : 0 });
  const text = one.last ?? one.text;
  for (let length = 1; length < text.length; length++) {
    const start = text.slice(0, length);
    add({ at, kind: 'alone', dir: one.dir, className: 'none', html: `${start}<b>…</b>`, line: 0, start });
    add({ at, kind: 'beside', dir: one.dir, className: 'none', html: `${start}…`, line: 0, start });
  }
});

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: P; src: ${font('BakeParitySans-Regular.ttf')}; }
@font-face { font-family: H; src: ${font('BakeParityHebrew-Regular.ttf')}; }
body { margin: 0; height: ${boxes.length * LINE * 2}px; background: #fff; }
div { position: absolute; left: 0; width: ${WIDTH}px; font: 24px/${LINE}px P, H; color: #000; overflow: hidden; }
b { display: inline-block; font-weight: inherit; }
.none, .one { white-space: nowrap; height: ${LINE}px; }
.one { text-overflow: ellipsis; }
.two { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
</style>${boxes.map((box) => `<div dir="${box.dir}" class="${box.className}" style="top:${box.top}px">${box.html}</div>`).join('')}`;

const wrong = [];
for (const scale of SCALES) {
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  try {
    const page = await browser.newPage({ viewport: { width: 200, height: 800 }, deviceScaleFactor: scale });
    await page.setContent(html);
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].map((face) => `${face.family} ${face.status}`);
    });
    if (fonts.join() !== 'P loaded,H loaded') throw new Error(`fonts: ${fonts}`);
    const drawn = [];
    // One picture for each box: a page of all boxes is higher than a picture can be at 3x.
    for (const box of boxes) {
      const clip = { x: 0, y: box.top + box.line * LINE, width: WIDTH, height: LINE };
      drawn.push((await page.screenshot({ clip, fullPage: true })).toString('base64'));
    }
    const off = await page.evaluate(
      async ([pictures, pairs]) => {
        const values = await Promise.all(
          pictures.map(async (picture) => {
            const image = new Image();
            image.src = `data:image/png;base64,${picture}`;
            await image.decode();
            const canvas = new OffscreenCanvas(image.width, image.height);
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height).data;
          }),
        );
        return pairs.map(([a, b]) => values[a].reduce((sum, value, i) => sum + (value !== values[b][i]), 0));
      },
      [drawn, boxes.map((box, i) => [boxes.findIndex((other) => other.at === box.at), i])],
    );
    CASES.forEach((one, at) => {
      const nearest = (kind) =>
        boxes
          .map((box, i) => ({ ...box, off: off[i] }))
          .filter((box) => box.at === at && box.kind === kind)
          .sort((a, b) => a.off - b.off)[0];
      const [alone, beside] = [nearest('alone'), nearest('beside')];
      const answer =
        alone.off * 10 <= beside.off && beside.off > 0
          ? 'alone'
          : beside.off * 10 <= alone.off && alone.off > 0
            ? 'beside'
            : 'no answer';
      console.log(
        JSON.stringify({
          chromium: browser.version(),
          scale,
          case: one.name,
          answer,
          alone: [alone.start, alone.off],
          beside: [beside.start, beside.off],
        }),
      );
      if (answer !== (one.want ?? 'alone')) wrong.push(`${one.name} at ${scale}x: ${answer}`);
    });
  } finally {
    await browser.close();
  }
}
console.log(wrong.length ? `not as expected:\n${wrong.join('\n')}` : 'ok: every inserted "…" is shaped on its own');
process.exitCode = wrong.length ? 1 : 0;
