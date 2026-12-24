// Which sign does Chromium draw for the "…" of a cut text?
//   node tests/e2e/parity5/ellipsis-probe.mjs      one line for each case and scale, then "ok" or what is wrong
//
// The parity font has two signs for "…", read from its tables (2048 units for 1 em, y from the baseline up):
//   middle   the font's plain sign, glyph 205: 2048 wide, ink from y 644 to 913
//   low      `locl` of the Latin script puts glyph 499 in its place: 2169 wide, ink from y -27 to 259
// So the height of the dots over the baseline tells the sign. At 24 px the two are 7.8 px apart.
// The dots are the only ink of these texts that is lower than 6 px; no letter used here is. The baseline is the
// lower edge of an empty inline-block in the same line. No two pictures are compared.
//
// Controls, in the page's own text, where the features of the font can be chosen:
//   "nanb…" with `locl` off has to be middle, and with `locl` on it has to be low. Otherwise the probe does not see
//   the difference. The case without a setting only tells what a page's own "…" gets; nothing depends on it.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { chromiumArgs } from './web.ts';

const SCALES = [1, 2, 2.625, 3];
const SIZE = 24;
const LINE = 48; // 126 device px at 2.625x: each line starts on a whole device pixel
const SIGNS = { middle: [644, 913], low: [-27, 259] };
const font = (name) =>
  `url(data:font/ttf;base64,${readFileSync(new URL(`./fonts/${name}`, import.meta.url)).toString('base64')})`;

const latin = 'nanbncndnenfnhn';
const hebrew = 'שלוםעולםשלוםעולם';
const CASES = [
  {
    name: 'control: page text, locl off',
    html: '<u style="font-feature-settings:\'locl\' 0">nanb…</u>',
    want: 'middle',
  },
  { name: 'control: page text, locl on', html: '<u style="font-feature-settings:\'locl\' 1">nanb…</u>', want: 'low' },
  { name: 'to know: page text, no setting', html: 'nanb…' },
  { name: 'to know: page text, "…" alone', html: '…' },
  { name: 'cut, one line, left to right', html: latin, cut: 'one', want: 'middle' },
  { name: 'cut, one line, right to left, Hebrew', html: hebrew, dir: 'rtl', cut: 'one', want: 'middle' },
  { name: 'cut, one line, right to left, Latin', html: latin, dir: 'rtl', cut: 'one', want: 'middle' },
  // The long word has no room beside the first one, so it starts the second line.
  { name: 'cut, second line, left to right', html: `nnnnnnnn ${latin}`, cut: 'two', want: 'middle' },
  {
    name: 'cut, second line, right to left, Hebrew',
    html: `שלוםעולם ${hebrew}`,
    dir: 'rtl',
    cut: 'two',
    want: 'middle',
  },
  { name: 'cut, second line, right to left, Latin', html: `nnnnnnnn ${latin}`, dir: 'rtl', cut: 'two', want: 'middle' },
];

const rows = CASES.map((one, i) => ({ ...one, top: i * 2 * LINE, line: one.cut === 'two' ? 1 : 0 }));
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: P; src: ${font('BakeParitySans-Regular.ttf')}; }
@font-face { font-family: H; src: ${font('BakeParityHebrew-Regular.ttf')}; }
body { margin: 0; background: #fff; }
div, p { position: absolute; margin: 0; font: ${SIZE}px/${LINE}px P, H; color: #000; }
div { left: 0; width: 160px; overflow: hidden; }
p { left: 200px; }
u { text-decoration: none; }
i { display: inline-block; width: 0; height: 0; }
.none, .one { white-space: nowrap; }
.one { text-overflow: ellipsis; }
.two { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
</style><p>n<i></i></p>${rows
  .map(
    ({ dir = 'ltr', cut = 'none', top, html }) => `<div dir="${dir}" class="${cut}" style="top:${top}px">${html}</div>`,
  )
  .join('')}`;

/** In the page: the rows and columns of the low ink in each line, in device px from the top left of the line. */
const lowInk = async ([picture, lines, width, height, lowest]) => {
  const image = new Image();
  image.src = `data:image/png;base64,${picture}`;
  await image.decode();
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return lines.map((top) => {
    const { data } = context.getImageData(0, top, width, height);
    const found = [];
    for (let x = 0; x < width; x++) {
      const column = [];
      for (let y = 0; y < height; y++) if (data[4 * (y * width + x)] < 128) column.push(y);
      if (!column.length) continue;
      const last = found.at(-1);
      if (last?.right === x - 1) {
        last.right = x;
        last.top = Math.min(last.top, column[0]);
        last.bottom = Math.max(last.bottom, column.at(-1));
      } else found.push({ left: x, right: x, top: column[0], bottom: column.at(-1) });
    }
    return { all: found.length, dots: found.filter((one) => one.bottom - one.top + 1 < lowest) };
  });
};

const results = await Promise.all(
  SCALES.map(async (scale) => {
    const browser = await chromium.launch({ args: chromiumArgs(scale) });
    try {
      const viewport = { width: 240, height: rows.length * 2 * LINE };
      const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
      await page.setContent(html);
      const { fonts, baseline } = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          fonts: [...document.fonts].map((face) => `${face.family} ${face.status}`).join(),
          baseline: document.querySelector('p i').getBoundingClientRect().bottom,
        };
      });
      if (fonts !== 'P loaded,H loaded') throw new Error(`fonts: ${fonts}`);
      const px = (value) => Math.round(value * scale);
      const ink = await page.evaluate(lowInk, [
        (await page.screenshot()).toString('base64'),
        rows.map(({ top, line }) => px(top + line * LINE)),
        px(160),
        px(LINE),
        6 * scale,
      ]);
      return { version: browser.version(), scale, baseline: Math.round(baseline * scale), ink };
    } finally {
      await browser.close();
    }
  }),
);

const wrong = [];
for (const { version, scale, baseline, ink } of results) {
  console.log(`\nChromium ${version}, ${scale}x, baseline ${baseline} device px under the top of the line`);
  const centres = Object.entries(SIGNS).map(([name, [from, to]]) => [name, ((from + to) / 2 / 2048) * SIZE * scale]);
  rows.forEach(({ name, want }, i) => {
    const { all, dots } = ink[i];
    // The middle of the dots over the baseline. The edges of the ink are whole pixels, so it can be 1 px off, and
    // 1 px more for the baseline. The two signs are at least 7.8 device px apart, so no other sign can come near.
    const heights = dots.map((dot) => baseline - (dot.top + dot.bottom + 1) / 2);
    const signs = heights.map((height) => centres.find(([, centre]) => Math.abs(height - centre) <= 2)?.[0] ?? 'none');
    const answer =
      dots.length === 3 && new Set(signs).size === 1 ? signs[0] : `no answer (${dots.length} dots: ${signs})`;
    const at = dots.length ? `x ${dots[0].left} to ${dots.at(-1).right}` : '';
    console.log(
      `  ${name.padEnd(42)}${answer.padEnd(8)} ${heights.join(' ')} over the baseline, ${at}, ${all - dots.length} letters`,
    );
    if (want && answer !== want) wrong.push(`${scale}x, ${name}: ${answer}, not ${want}`);
  });
  console.log(`  expected heights: ${centres.map(([name, centre]) => `${name} ${centre.toFixed(1)}`).join(', ')}`);
}
console.log(
  wrong.length
    ? `\nnot as expected:\n${wrong.join('\n')}`
    : '\nok: every cut text ends in the plain sign, as a "…" on its own',
);
process.exitCode = wrong.length ? 1 : 0;
