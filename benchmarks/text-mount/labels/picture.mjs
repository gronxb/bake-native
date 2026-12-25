// Where the ink of each label is, in device px from the left edge of its box and from the top of its row.
//   PW=<path of playwright> node picture.mjs chromium <scale> <emoji font> <picture.png to write>
//   PW=<path of playwright> node picture.mjs read <scale> <picture.png>
// Both use the same reader. <emoji font>: NotoColorEmoji.ttf from the device whose picture is compared.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch, platform, release } from 'node:os';
import { HEIGHT, LABELS, MARK, styleOf, WIDTH } from './rows.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PW);
const [mode, scaleText, ...files] = process.argv.slice(2);
const scale = Number(scaleText);
if (!(scale > 0) || !((mode === 'chromium' && files.length === 2) || (mode === 'read' && files.length === 1)))
  throw new Error('usage: chromium <scale> <emoji font> <picture.png> | read <scale> <picture.png>');

const browser = await chromium.launch({ args: [`--force-device-scale-factor=${mode === 'chromium' ? scale : 1}`] });
let picture;
if (mode === 'chromium') {
  const fonts = [new URL('../../../packages/core/fonts/Geist-Variable.ttf', import.meta.url), files[0]].map((f) => readFileSync(f));
  const sha = fonts.map((f) => createHash('sha256').update(f).digest('hex'));
  console.log(`Chromium ${browser.version()}, ${platform()} ${release()} ${arch()}, scale ${scale}`);
  console.log(`Geist ${sha[0]}\nemoji ${sha[1]}`);
  const [geist, emoji] = fonts.map((f) => `url(data:font/ttf;base64,${f.toString('base64')})`);
  const css = (style) => Object.entries(style).map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:${v}`).join(';');
  const page = await browser.newPage({ viewport: { width: 400, height: 600 }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Geist;font-weight:100 900;src:${geist}} @font-face{font-family:Emoji;src:${emoji}}
body{margin:0;background:#fff} .label{font-family:Geist,Emoji;color:#111;line-height:24px}</style>
<div style="width:${WIDTH}px;height:${MARK.height}px;background:${MARK.color}"></div>
${LABELS.map((l) => `<div style="height:${HEIGHT}px"><div class="label" style="${css(styleOf(l))}">${l.text}</div></div>`).join('')}`);
  const loaded = await page.evaluate(async () => {
    await Promise.all([document.fonts.load('16px Geist'), document.fonts.load('16px Emoji', '\u{1f44d}')]);
    return [...document.fonts].map((f) => f.status);
  });
  if (loaded.some((status) => status !== 'loaded')) throw new Error(`fonts: ${loaded}`);
  picture = await page.screenshot({ path: files[1] });
} else picture = readFileSync(files[0]);

const reader = await browser.newPage();
const rows = await reader.evaluate(
  async ([src, scale, spaces, WIDTH, HEIGHT, mark]) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + src;
    await image.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [image.width, image.height];
    const pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0);
    const { data, width, height } = pen.getImageData(0, 0, image.width, image.height);
    const isMark = (i) => data[i] > 240 && data[i + 1] < 16 && data[i + 2] > 240;
    let at = 0;
    while (at < data.length && !isMark(at)) at += 4;
    if (at >= data.length) throw new Error('the bar above the rows is not in the picture');
    const left = (at / 4) % width;
    const top = Math.floor(at / 4 / width);
    let bar = left;
    while (bar < width && isMark((top * width + bar) * 4)) bar++;
    if (Math.abs(bar - left - WIDTH * scale) > 1) throw new Error(`the bar is ${bar - left} px wide: not a picture at scale ${scale}`);
    // Ink: the darkest channel is at least half dark. The emoji is yellow, so its blue is dark.
    const ink = (x, y) => Math.min(...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)) < 128;
    return spaces.map((_, row) => {
      const from = Math.round(top + (mark.height + row * HEIGHT) * scale);
      const to = Math.min(height, Math.round(from + HEIGHT * scale));
      const xs = [];
      const ys = new Set();
      for (let x = left; x < Math.min(width, left + (WIDTH + 8) * scale); x++) {
        let any = false;
        for (let y = from; y < to; y++) if (ink(x, y)) { any = true; ys.add(y - from); }
        if (any) xs.push(x - left);
      }
      // The widest gaps are the spaces between the words.
      const gaps = xs.map((x, i) => [i && x - xs[i - 1], i]).sort((a, b) => b[0] - a[0]);
      const starts = [0, ...gaps.slice(0, spaces[row]).map(([, i]) => i)].sort((a, b) => a - b);
      if (!xs.length) throw new Error(`row ${row} has no ink`);
      const words = starts.map((i, n) => [xs[i], xs[(starts[n + 1] ?? xs.length) - 1]]);
      return { words, rows: [Math.min(...ys), Math.max(...ys)] };
    });
  },
  [picture.toString('base64'), scale, LABELS.map((l) => l.text.split(' ').length - 1), WIDTH, HEIGHT, MARK],
);
LABELS.forEach((l, i) => {
  const { words, rows: [first, last] } = rows[i];
  console.log(`${l.name} | words ${words.map((w) => w.join('-')).join(' ')} | rows ${first}-${last}`);
});
await browser.close();
