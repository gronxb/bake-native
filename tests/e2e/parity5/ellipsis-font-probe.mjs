// In which font and size does Chromium draw the "…" of a cut text, when the letter it replaces is in another font than
// the block's first one: by fallback, or by a nested <span>?
//   node tests/e2e/parity5/ellipsis-font-probe.mjs     one JSON line for each row, then "ok" or the rows without an answer
//
// Each cut text is compared, pixel by pixel, with the same text cut at each letter by hand and a "…" of its own in each
// font and size it could have. "off" is the number of values in which the nearest one differs, "next" that of the
// nearest one in another font or size. A row has an answer only when off is at most a tenth of next.
// Sans is the parity font, Mono is Courier New: it has the Hebrew letters and a "…" of its own, much narrower.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

const SCALES = [1, 2, 2.625, 3];
const sans = readFileSync(new URL('./fonts/BakeParitySans-Regular.ttf', import.meta.url)).toString('base64');
const WIDTH = 160;
const LINE = 48;
const latin = 'nanbncndnenfnhn';
const hebrew = 'שלוםעולםזוהיפסקה';

const first = { 'first font': '24px Sans', 'second font': '24px Mono' };
// Ascii is Sans without its "…".
const DOTS = 'three full stops of the first font';
const without = { 'second font': '24px Mono', "browser's default font": '24px Times New Roman', [DOTS]: '24px Sans' };
const nested = {
  "block's font, block's size": '24px Sans',
  "span's font, span's size": '32px Mono',
  "block's font, span's size": '32px Sans',
  "span's font, block's size": '24px Mono',
};
// `left` is the text before the word that is cut. In a left-to-right line the word's right end is cut: for Hebrew that
// is its first letters.
const TEXTS = [
  { name: '1 fallback, cut in Hebrew, ltr', font: 'Sans, Mono', dir: 'ltr', left: 'nn', word: hebrew, fonts: first },
  { name: '1 fallback, cut in Hebrew, rtl', font: 'Sans, Mono', dir: 'rtl', left: 'שלו', word: hebrew, fonts: first },
  { name: '1 fallback, cut in Latin, ltr', font: 'Sans, Mono', dir: 'ltr', left: 'של', word: latin, fonts: first },
  {
    name: '1 first font has no "…", Hebrew, ltr',
    font: 'Ascii, Mono',
    dir: 'ltr',
    left: 'nn',
    word: hebrew,
    fonts: without,
  },
  {
    name: '1 first font has no "…", Latin, ltr',
    font: 'Ascii, Mono',
    dir: 'ltr',
    left: 'של',
    word: latin,
    fonts: without,
  },
  { name: '2 cut inside the span', font: 'Sans', dir: 'ltr', left: 'nn', word: latin, span: true, fonts: nested },
  { name: '2 cut behind the span', font: 'Sans', dir: 'ltr', left: '<s>nn</s>', word: latin, fonts: nested },
];
const CASES = ['text-overflow', 'line-clamp'].flatMap((cut) => TEXTS.map((text) => ({ ...text, cut })));

const boxes = [];
const add = (box) => boxes.push({ ...box, top: boxes.length * LINE * 2 });
CASES.forEach((one, at) => {
  const line = (word, sign = '') => `${one.left}${one.span ? `<s>${word}</s>` : word}${sign}`;
  const clamp = one.cut === 'line-clamp';
  add({
    at,
    className: clamp ? 'clamp' : 'over',
    html: `${clamp ? (one.dir === 'rtl' ? 'שלוםעולםש ' : 'nnnnnnnn ') : ''}${line(one.word)}`,
    line: clamp ? 1 : 0,
  });
  const fromStart = one.word === hebrew && one.dir === 'ltr';
  // The second line of a clamp has only the letters that fit: `nn` and nine of 14.4 px.
  const end = clamp ? 9 : one.word.length;
  for (let gone = 1; gone < one.word.length; gone++) {
    const word = fromStart ? one.word.slice(gone, end) : one.word.slice(0, -gone);
    if (!word) break;
    for (const [label, font] of Object.entries(one.fonts)) {
      const [size, family] = font.split(/ (.*)/);
      // Sans has two signs. In a right-to-left box of its own a "…" is the one that Chromium puts into a cut text.
      const sign = `<b dir="rtl" style="font-size:${size};font-family:'${family}'">${label === DOTS ? '...' : '…'}</b>`;
      add({ at, className: 'none', html: line(word, sign), line: 0, label, kept: word.length });
    }
  }
});

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Sans; src: url(data:font/ttf;base64,${sans}); }
@font-face { font-family: Ascii; src: url(data:font/ttf;base64,${sans}); unicode-range: U+0-7F; }
@font-face { font-family: Mono; src: local('Courier New'); }
body { margin: 0; background: #fff; }
div { position: absolute; left: 0; width: ${WIDTH}px; font-size: 24px; line-height: ${LINE}px; color: #000; overflow: hidden; }
s { font: 32px/0 Mono; text-decoration: none; }
b { display: inline-block; font-weight: inherit; line-height: 0; }
.none, .over { white-space: nowrap; height: ${LINE}px; }
.over { text-overflow: ellipsis; }
.clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
</style>`;
const block = (box) =>
  `<div dir="${CASES[box.at].dir}" class="${box.className}" style="top:${box.top % 9600}px;font-family:${CASES[box.at].font}">${box.html}</div>`;

async function measure(scale) {
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  try {
    const page = await browser.newPage({ viewport: { width: 200, height: 9600 / 8 }, deviceScaleFactor: scale });
    const drawn = [];
    let fonts;
    // 100 boxes on each page, and one picture for each box.
    for (let from = 0; from < boxes.length; from += 100) {
      const some = boxes.slice(from, from + 100);
      await page.setContent(`${html}<div style="top:9600px"></div>${some.map(block).join('')}`);
      fonts = await page.evaluate(async () => {
        for (const face of document.fonts) await face.load();
        return [...document.fonts].map((face) => `${face.family} ${face.status}`).join();
      });
      if (fonts !== 'Sans loaded,Ascii loaded,Mono loaded') throw new Error(`fonts: ${fonts}`);
      for (const box of some) {
        const clip = { x: 0, y: (box.top % 9600) + box.line * LINE, width: WIDTH, height: LINE };
        drawn.push((await page.screenshot({ clip, fullPage: true })).toString('base64'));
      }
    }
    const read = await page.evaluate(
      async ([pictures, pairs]) => {
        const values = await Promise.all(
          pictures.map(async (picture) => {
            const image = new Image();
            image.src = `data:image/png;base64,${picture}`;
            await image.decode();
            const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height);
          }),
        );
        return pairs.map(([a, b]) => {
          const [one, other] = [values[a].data, values[b].data];
          let off = 0;
          for (let i = 0; i < one.length; i++) if (one[i] !== other[i]) off++;
          const inked = [];
          if (a === b) {
            for (let x = 0; x < values[a].width; x++) {
              let ink = false;
              for (let y = 0; y < values[a].height; y++) ink ||= one[(y * values[a].width + x) * 4] < 128;
              if (ink && inked.at(-1)?.[1] === x - 1) inked.at(-1)[1] = x;
              else if (ink) inked.push([x, x]);
            }
          }
          return { off, inked };
        });
      },
      [drawn, boxes.map((box, i) => [boxes.findIndex((other) => other.at === box.at), i])],
    );
    const widths = await page.evaluate(
      (names) => {
        const context = new OffscreenCanvas(1, 1).getContext('2d');
        return Object.fromEntries(
          names.map((name) => {
            context.font = name.replace(/ (.*)/, ' "$1"');
            return [name, Number(context.measureText('…').width.toFixed(2))];
          }),
        );
      },
      [...new Set(TEXTS.flatMap((text) => Object.values(text.fonts)))],
    );
    if (scale === 1) console.log('width of "…", px:', JSON.stringify(widths));
    return CASES.map((one, at) => {
      const own = boxes.findIndex((box) => box.at === at);
      const all = boxes.map((box, i) => ({ ...box, off: read[i].off })).filter((box) => box.at === at && box.label);
      all.sort((a, b) => a.off - b.off);
      const next = all.find((box) => box.label !== all[0].label);
      const dots = one.dir === 'rtl' ? read[own].inked.slice(0, 3) : read[own].inked.slice(-3);
      return {
        chromium: browser.version(),
        scale,
        cut: one.cut,
        text: one.name,
        answer: all[0].off * 10 <= next.off && next.off > 0 ? all[0].label : 'no answer',
        kept: all[0].kept,
        off: all[0].off,
        next: next.off,
        dotsPx: Number(((dots.at(-1)[1] + 1 - dots[0][0]) / scale).toFixed(2)),
      };
    });
  } finally {
    await browser.close();
  }
}

const rows = (await Promise.all(SCALES.map(measure))).flat();
for (const row of rows) console.log(JSON.stringify(row));
const open = rows.filter((row) => row.answer === 'no answer');
console.log(open.length ? `without an answer: ${open.length}` : 'ok: every row has an answer');
process.exitCode = open.length ? 1 : 0;
