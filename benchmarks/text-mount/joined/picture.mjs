// The parts of each word that hang together, in device px from the left edge of the page.
//   PW=<path of playwright> node picture.mjs chromium <scale> <picture.png to write> [Arabic font] [sans font] [serif font]
//   PW=<path of playwright> node picture.mjs read <scale> <picture.png>
// Without font files Chromium gets the same rules as the app and no others: a word without `font-family` has Chromium's default font.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch, platform, release } from 'node:os';
import { HEIGHT, MARK, WIDTH, WORDS } from './rows.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PW);
const [mode, scaleText, file, ...fonts] = process.argv.slice(2);
const scale = Number(scaleText);
if (!(scale > 0) || !file || (mode !== 'chromium' && mode !== 'read')) throw new Error('usage: see the top of this file');

const browser = await chromium.launch({ args: [`--force-device-scale-factor=${mode === 'chromium' ? scale : 1}`] });
if (mode === 'chromium') {
  console.log(`Chromium ${browser.version()}, ${platform()} ${release()} ${arch()}, scale ${scale}`);
  const names = ['Arabic', 'Sans', 'Serif'];
  const faces = fonts.map((path, i) => {
    const bytes = readFileSync(path);
    console.log(`${names[i]} ${path} ${createHash('sha256').update(bytes).digest('hex')}`);
    return `@font-face{font-family:File${names[i]};src:url(data:font/ttf;base64,${bytes.toString('base64')})}`;
  });
  const app = readFileSync(new URL('./App.tsrx', import.meta.url), 'utf8');
  const rules = app.slice(app.indexOf('<style>') + 7, app.indexOf('</style>')); // one place for the rules of both sides
  const families = fonts.length ? '.word{font-family:FileSans,FileArabic,system-ui}.serif{font-family:FileSerif,serif}' : '';
  const page = await browser.newPage({ viewport: { width: 400, height: 520 }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${faces.join('')}${rules}
body{margin:0;background:#fff}${families}</style>
<div style="width:${WIDTH}px;height:${MARK.height}px;background:${MARK.color}"></div>
${WORDS.map(({ parts: [before, inner, after], serif }) => `<div style="height:${HEIGHT}px"><div class="word${serif ? ' serif' : ''}">${before}${inner ? `<span class="inside">${inner}</span>${after}` : ''}</div></div>`).join('')}`);
  await page.evaluate(() => Promise.all([...document.fonts].map((face) => face.load())));
  await page.screenshot({ path: file });
  // The fonts that Chromium really used for each word, with the number of glyphs.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '.word' });
  for (const [i, nodeId] of nodeIds.entries()) {
    const used = (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
    console.log(`${WORDS[i].name} | fonts | ${used.map((font) => `${font.familyName} (${font.postScriptName}) ${font.glyphCount}`).join(', ')}`);
  }
}

const reader = await browser.newPage();
const words = await reader.evaluate(
  async ([src, scale, count, WIDTH, HEIGHT, bar]) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + src;
    await image.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [image.width, image.height];
    const pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0);
    const { data, width } = pen.getImageData(0, 0, image.width, image.height);
    const isMark = (i) => data[i] > 230 && data[i + 1] < 70 && data[i + 2] > 230;
    let at = 0;
    while (at < data.length && !isMark(at)) at += 4;
    if (at >= data.length) throw new Error('the bar above the rows is not in the picture');
    const left = (at / 4) % width;
    const top = Math.floor(at / 4 / width);
    let end = left;
    while (end < width && isMark((top * width + end) * 4)) end++;
    if (Math.abs(end - left - WIDTH * scale) > 1) throw new Error(`the bar is ${end - left} px wide: not a picture at scale ${scale}`);
    return Array.from({ length: count }, (_, row) => {
      const from = Math.round(top + (bar + row * HEIGHT) * scale);
      const to = Math.round(from + HEIGHT * scale);
      const groups = [];
      for (let x = left, inside = false; x < end; x++) {
        let ink = false;
        for (let y = from; y < to && !ink; y++) {
          const i = (y * width + x) * 4;
          ink = Math.min(data[i], data[i + 1], data[i + 2]) < 128;
        }
        if (ink && !inside) groups.push([x - left, x - left]);
        if (ink) groups.at(-1)[1] = x - left;
        inside = ink;
      }
      return groups;
    });
  },
  [readFileSync(file).toString('base64'), scale, WORDS.length, WIDTH, HEIGHT, MARK.height],
);
WORDS.forEach((word, i) => {
  if (!words[i].length) throw new Error(`${word.name} has no ink`);
  console.log(`${word.name} | ${words[i].length} parts | ${words[i].map((g) => g.join('-')).join(' ')}`);
});
await browser.close();
