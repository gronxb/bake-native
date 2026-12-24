// In which font and size does Chromium draw the "…" of a cut text, when the letter it replaces is in another font than
// the block's first one: by fallback, or by a nested <span>?
//   node tests/e2e/parity5/ellipsis-font-probe.mjs     one JSON line for each row, then "ok" or the rows without an answer
//   … --again     puts the boxes into the page a second time, after every font is loaded: does the loading order matter?
//
// The block of a "2" row is in 24 px, its span in 32 px Mono. The rows with Ascii ask for the sign of a block whose first
// font has no "…": is it still the block that decides, and does the "…" of the span ever count?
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
const file = readFileSync(
  new URL('../../../native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf', import.meta.url),
).toString('base64');
const noSpaceGlyph = readFileSync(new URL('./fonts/BakeParityHebrew-Regular.ttf', import.meta.url)).toString('base64');
const AGAIN = process.argv.includes('--again');
const WIDTH = 160;
const LINE = 48;
// The boxes on one page. All of it is inside the window: Chromium cannot always take a picture of more.
const ON_PAGE = 40;
const PAGE = ON_PAGE * LINE * 2;
const latin = 'nanbncndnenfnhn';
const hebrew = 'שלוםעולםזוהיפסקה';

const first = { 'first font': '24px Sans', 'second font': '24px Mono' };
// Ascii is Sans without its "…".
const DOTS = 'three full stops of the first font';
const without = {
  'second font': '24px Mono',
  "browser's default font": '24px Times New Roman',
  [DOTS]: '24px Sans|...',
};
// The font of each row is the first name; a "..." or a letter spacing stands behind it.
const listed = {
  'first font': '24px Sans',
  'three full stops of the first font': '24px Sans|...',
  'second font': '24px Mono',
  'three full stops of the second font': '24px Mono|...',
  "browser's default font": '24px Times New Roman',
  "three full stops of the browser's default font": '24px Times New Roman|...',
};
const inFile = { ...listed, 'first font': '24px Sans', 'three full stops of the first font': '24px File|...' };
const SPACING = 6;
const spaced = {
  'three full stops, not spaced': '24px Sans|...',
  'three full stops, spaced': `24px Sans|...|${SPACING}`,
};
const nested = {
  "block's font, block's size": '24px Sans',
  "span's font, span's size": '32px Mono',
  "block's font, span's size": '32px Sans',
  "span's font, block's size": '24px Mono',
};
const nestedWithout = {
  "three full stops, block's font, block's size": '24px Sans|...',
  "three full stops, block's font, span's size": '32px Sans|...',
  "three full stops, span's font, span's size": '32px Mono|...',
  "span's font, span's size": '32px Mono',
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
  {
    name: '2 cut inside the span, the block has no "…"',
    font: 'Ascii',
    dir: 'ltr',
    left: 'nn',
    word: latin,
    span: true,
    fonts: nestedWithout,
  },
  {
    name: '2 cut behind the span, the block has no "…"',
    font: 'Ascii',
    dir: 'ltr',
    left: '<s>nn</s>',
    word: latin,
    fonts: nestedWithout,
  },
  { name: '3 a name without a font, then Sans, Mono', font: 'Missing, Sans, Mono', word: latin, fonts: listed },
  { name: '3 a name without a font, then no "…"', font: 'Missing, Ascii, Mono', word: latin, fonts: listed },
  { name: '4 the file has no "…", no range', font: 'File, Mono', word: latin, fonts: inFile },
  { name: '4 the range leaves out "…"', font: 'Ascii, Mono', word: latin, fonts: listed },
  { name: '4 the range leaves out "…" and the full stop', font: 'NoStop, Mono', word: latin, fonts: listed },
  { name: '4 the range leaves out the space, not "…"', font: 'NoSpace, Mono', word: latin, fonts: listed },
  // The font with the space is the one that is asked for a "…". The sign is then found in the whole list.
  {
    name: '4 the first has "…" and no space, the second a space and no "…"',
    font: 'NoSpace, Ascii, Mono',
    word: latin,
    fonts: listed,
  },
  { name: '4 the first has no "…" and no space', font: 'Letters, Mono', word: latin, fonts: listed },
  // No listed font is the CSS "first available font". A "…" of the second font or of the browser's default font means that
  // the default font was asked, three full stops of the first font that the first one was.
  { name: '7 no range has the space, the second has "…"', font: 'Letters, MonoSign', word: latin, fonts: listed },
  { name: '7 no range has the space or "…"', font: 'Letters, MonoLetters', word: latin, fonts: listed },
  // The range has the space and "…", the file has neither and no full stop. Three full stops of the second font: the
  // range decides. A "…" of the second font: the file does.
  { name: '8 the file has no space, its range does', font: 'NoSpaceGlyph, Mono', word: latin, fonts: listed },
  // Only text-overflow: a clamp breaks the line in front of the word.
  {
    name: '6 cut in the word after a space',
    font: 'Sans',
    left: 'nn ',
    word: latin,
    fonts: first,
    cuts: ['text-overflow'],
  },
  { name: '5 letter spacing, three full stops', font: 'Ascii, Mono', word: latin, fonts: spaced, spacing: SPACING },
].map((text) => ({ dir: 'ltr', left: 'nn', ...text }));
const CASES = ['text-overflow', 'line-clamp'].flatMap((cut) =>
  TEXTS.filter((text) => !text.cuts || text.cuts.includes(cut)).map((text) => ({ ...text, cut })),
);

const boxes = [];
const add = (box) => boxes.push({ ...box, top: boxes.length * LINE * 2 });
CASES.forEach((one, at) => {
  const line = (word, sign = '') => `${one.left}${one.span ? `<s>${word}</s>` : word}${sign}`;
  const clamp = one.cut === 'line-clamp';
  add({
    at,
    className: clamp ? 'clamp' : 'over',
    html: `${clamp ? (one.dir === 'rtl' ? 'שלוםעולםש ' : one.spacing ? 'nnnnn ' : 'nnnnnnnn ') : ''}${line(one.word)}`,
    line: clamp ? 1 : 0,
  });
  const fromStart = one.word === hebrew && one.dir === 'ltr';
  // The second line of a clamp has only the letters that fit: `nn` and nine of 14.4 px.
  const end = clamp ? 9 : one.word.length;
  for (let gone = 1; gone < one.word.length; gone++) {
    const word = fromStart ? one.word.slice(gone, end) : one.word.slice(0, -gone);
    if (!word) break;
    for (const [label, font] of Object.entries(one.fonts)) {
      const [face, text = '…', spacing = 0] = font.split('|');
      const [size, family] = face.split(/ (.*)/);
      // Sans has two signs. In a right-to-left box of its own a "…" is the one that Chromium puts into a cut text.
      const style = `font-size:${size};font-family:'${family}';letter-spacing:${spacing}px`;
      const sign = `<b dir="${text === '…' ? 'rtl' : 'ltr'}" style="${style}">${text}</b>`;
      add({ at, className: 'none', html: line(word, sign), line: 0, label, kept: word.length });
    }
  }
});

const FACES = 'Sans Ascii File NoStop NoSpace Letters NoSpaceGlyph MonoSign MonoLetters Mono'.split(' ');
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Sans; src: url(data:font/ttf;base64,${sans}); }
@font-face { font-family: Ascii; src: url(data:font/ttf;base64,${sans}); unicode-range: U+0-7F; }
@font-face { font-family: File; src: url(data:font/ttf;base64,${file}); }
@font-face { font-family: NoStop; src: url(data:font/ttf;base64,${sans}); unicode-range: U+0-2D, U+2F-7F; }
@font-face { font-family: NoSpace; src: url(data:font/ttf;base64,${sans}); unicode-range: U+21-7F, U+2026; }
@font-face { font-family: Letters; src: url(data:font/ttf;base64,${sans}); unicode-range: U+21-7F; }
@font-face { font-family: NoSpaceGlyph; src: url(data:font/ttf;base64,${noSpaceGlyph}); }
@font-face { font-family: MonoSign; src: local('Courier New'); unicode-range: U+21-7F, U+2026; }
@font-face { font-family: MonoLetters; src: local('Courier New'); unicode-range: U+21-7F; }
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
  `<div dir="${CASES[box.at].dir}" class="${box.className}" style="top:${box.top % PAGE}px;font-family:${CASES[box.at].font};letter-spacing:${CASES[box.at].spacing ?? 0}px">${box.html}</div>`;

async function measure(scale) {
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  try {
    const page = await browser.newPage({ viewport: { width: 200, height: PAGE }, deviceScaleFactor: scale });
    const drawn = [];
    let fonts;
    // One picture for each page. The boxes are cut out of it below.
    for (let from = 0; from < boxes.length; from += ON_PAGE) {
      const some = boxes.slice(from, from + ON_PAGE);
      await page.setContent(`${html}${some.map(block).join('')}`);
      fonts = await page.evaluate(async (again) => {
        for (const face of document.fonts) await face.load();
        if (again) document.body.innerHTML = String(document.body.innerHTML);
        return [...document.fonts].map((face) => `${face.family} ${face.status}`).join();
      }, AGAIN);
      if (fonts !== FACES.map((face) => `${face} loaded`).join()) throw new Error(`fonts: ${fonts}`);
      drawn.push((await page.screenshot()).toString('base64'));
    }
    const read = await page.evaluate(
      async ([pictures, tops, pairs, onPage, wide, high]) => {
        const pages = await Promise.all(
          pictures.map(async (picture) => {
            const image = new Image();
            image.src = `data:image/png;base64,${picture}`;
            await image.decode();
            const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
            context.drawImage(image, 0, 0);
            return context;
          }),
        );
        const values = tops.map((top, i) => pages[Math.floor(i / onPage)].getImageData(0, top, wide, high));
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
      [
        drawn,
        boxes.map((box) => ((box.top % PAGE) + box.line * LINE) * scale),
        boxes.map((box, i) => [boxes.findIndex((other) => other.at === box.at), i]),
        ON_PAGE,
        WIDTH * scale,
        LINE * scale,
      ],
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
      [...new Set(TEXTS.flatMap((text) => Object.values(text.fonts).map((font) => font.split('|')[0])))],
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
