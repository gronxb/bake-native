// What does Chromium show of a text in a box of two lines? The two rows of the Android tests that changed with the sign of a
// cut text:
//   A   TextEllipsisFontTest.noSignWhenTheCoreSendsNone
//   L   BakeFontListTest.aSmallLineHeightKeepsTheLinesAndTheEllipsis
//   node tests/e2e/parity5/clamp-sign-probe.mjs     one JSON line for each row, then "ok" or the rows without an answer
//
// The box is compared, pixel by pixel, with the same box around the text cut by hand at each character, with no sign or
// with a sign in each font it could have. "off" is the number of values in which the nearest one differs, "next" that of
// the nearest one that shows something else.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

const SCALES = [1, 2, 2.625, 3];
const read = (path) => readFileSync(new URL(path, import.meta.url));
const corpus = '../../../native/rust/crates/bake-text/corpus/fonts/';
// As the Android test does it: the Korean font with a larger em, so its characters are narrower.
const korean = read(`${corpus}BakeCorpusSans-Regular.ttf`);
for (let i = 0; i < korean.readUInt16BE(4); i++) {
  const record = 12 + 16 * i;
  if (korean.toString('latin1', record, record + 4) === 'head')
    korean.writeUInt16BE(4096, korean.readUInt32BE(record + 8) + 18);
}
const face = (name, bytes) =>
  `@font-face { font-family: ${name}; src: url(data:font/ttf;base64,${bytes.toString('base64')}); }`;
const style = `${face('Sans', read('./fonts/BakeParitySans-Regular.ttf'))}
${face('Latin', read(`${corpus}face/BakeFace-Regular.ttf`))}
${face('Korean', korean)}
body { margin: 0; background: #fff }
div { position: absolute; left: 0; top: 0; box-sizing: border-box; padding-top: 50px; font-size: 40px; color: #000; overflow: hidden }
.clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2 }`;

const H = 'HHHH HHHH HHHH';
const MIXED = 'HI 국규 12 국규 HI 국 34 HI 국규';
const list = { font: 'Latin, Korean', text: MIXED, width: 120, faces: ['Latin', 'Korean', 'Times New Roman'] };
const sans = { font: 'Sans', text: H, line: 48, faces: ['Sans', 'Times New Roman'] };
const ROWS = [
  { name: 'A three lines of text, -webkit-line-clamp: 2', ...sans, width: 164, clamp: true },
  { name: 'A three lines of text, height of two lines, no clamp', ...sans, width: 164 },
  { name: 'A two lines of text, -webkit-line-clamp: 2', ...sans, width: 250, clamp: true },
  { name: 'L line-height 20px, -webkit-line-clamp: 2', ...list, line: 20, clamp: true },
  { name: 'L line-height 60px, -webkit-line-clamp: 2', ...list, line: 60, clamp: true },
];
const box = (row, html, clamp) =>
  `<div class="${clamp ? 'clamp' : ''}" style="width:${row.width}px;line-height:${row.line}px;font-family:${row.font};${clamp ? '' : `height:${50 + 2 * row.line}px`}">${html}</div>`;

async function measure(scale) {
  const browser = await chromium.launch({ args: chromiumArgs(scale) });
  try {
    const page = await browser.newPage({ viewport: { width: 260, height: 180 }, deviceScaleFactor: scale });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${style}</style><main></main>`);
    await page.evaluate(() => Promise.all([...document.fonts].map((one) => one.load())));
    const picture = async (html) => {
      await page.evaluate((inner) => void (document.querySelector('main').innerHTML = inner), html);
      return (await page.screenshot()).toString('base64');
    };
    const rows = [];
    for (const row of ROWS) {
      const height = await page.evaluate(
        (inner) => {
          document.querySelector('main').innerHTML = inner;
          return document.querySelector('div').getBoundingClientRect().height;
        },
        box(row, row.text, row.clamp),
      );
      const own = await picture(box(row, row.text, row.clamp));
      const signs = [['no sign', '']];
      for (const name of row.faces) {
        for (const text of ['…', '...']) {
          // In a right-to-left box of its own a "…" is the glyph that Chromium puts into a cut text.
          const dir = text === '…' ? 'rtl' : 'ltr';
          signs.push([
            `${text} of ${name}`,
            `<b dir="${dir}" style="display:inline-block;line-height:0;font-weight:400;font-family:'${name}'">${text}</b>`,
          ]);
        }
      }
      const tries = [];
      for (let end = 6; end <= row.text.length; end++) {
        for (const [label, sign] of signs) {
          const line = row.text.slice(0, end).replace(/ $/, '&nbsp;') + sign;
          tries.push({ kept: row.text.slice(0, end), sign: label, hidden: '', html: box(row, line) });
          // Chromium still paints the lines after the clamp, and the box clips them. In a small line-height their tops show.
          if (row.line < 40) {
            for (let from = end; from < Math.min(end + 4, row.text.length); from++) {
              tries.push({
                kept: row.text.slice(0, end),
                sign: label,
                hidden: row.text.slice(from),
                html: box(row, `${line}<br>${row.text.slice(from)}`),
              });
            }
          }
        }
      }
      const pictures = [];
      for (const one of tries) pictures.push(await picture(one.html));
      const offs = await page.evaluate(
        async ([first, others]) => {
          const values = async (data) => {
            const image = new Image();
            image.src = `data:image/png;base64,${data}`;
            await image.decode();
            const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height).data;
          };
          const one = await values(first);
          const out = [];
          for (const other of others) {
            const two = await values(other);
            let off = 0;
            for (let i = 0; i < one.length; i++) if (one[i] !== two[i]) off++;
            out.push(off);
          }
          return out;
        },
        [own, pictures],
      );
      const all = tries.map((one, i) => ({ ...one, off: offs[i] })).sort((a, b) => a.off - b.off);
      // A sign on the third line is not seen. So several tries can be the same picture, and "no sign" is the answer then.
      const same = all.filter((one) => one.off === all[0].off);
      const next = all.find((one) => one.off > all[0].off);
      const seen = same.some((one) => one.sign === 'no sign') ? ['no sign'] : [...new Set(same.map((one) => one.sign))];
      rows.push({
        chromium: browser.version(),
        scale,
        row: row.name,
        lines: (height - 50) / row.line,
        sign: seen.join(' | '),
        kept: same[0].kept,
        after: same[0].hidden,
        off: all[0].off,
        next: next.off,
      });
    }
    return rows;
  } finally {
    await browser.close();
  }
}

const rows = (await Promise.all(SCALES.map(measure))).flat();
for (const row of rows) console.log(JSON.stringify(row));
const open = rows.filter((row) => row.off * 10 > row.next || row.sign.includes('|'));
console.log(open.length ? `without an answer: ${open.length}` : 'ok: every row has an answer');
process.exitCode = open.length ? 1 : 0;
