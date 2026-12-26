// Where Chromium cuts a word of joined letters that has a colored part and is wider than its line, with `overflow-wrap`.
// Command: PW=<path of playwright> node joined.cjs, in this folder. Device scale 3. The font is Bake Parity Arabic.
const { chromium } = require(process.env.PW);
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const font = readFileSync(join(__dirname, '../../../tests/e2e/parity5/fonts/BakeParityArabic-Regular.ttf'), 'base64');
const WORD = '\u0645\u062D\u0645\u062D\u062C\u062D\u0645\u0633\u062D\u0645\u0628\u062D\u0645\u062D';
const COLORED = `${WORD.slice(0, 4)}<span style="color:#cc0000">${WORD.slice(4, 9)}</span>${WORD.slice(9)}`;
const LINE = 120, SCALE = 3;

(async () => {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + SCALE] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  await tab.setContent(`<!doctype html><style>@font-face{font-family:A;src:url(data:font/ttf;base64,${font})}
    body{margin:0;background:#fff;color:#111}div{position:absolute;left:0;top:0;font:40px/${LINE}px A}</style><body>`);
  await tab.evaluate((word) => document.fonts.load('40px A', word), WORD);
  const show = (css, html) => tab.evaluate(([css, html]) => {
    document.body.innerHTML = `<div style="${css}">${html}</div>`;
    const box = document.querySelector('div'), letters = [], advances = []; let top;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let i = 0; i < node.length; i++) {
      const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
      const rect = range.getBoundingClientRect(), y = Math.round(rect.bottom);
      if (y !== top) { letters.push(0); top = y; }
      letters[letters.length - 1]++; advances.push(+rect.width.toFixed(3));
    }
    return { letters: letters.join('+'), advances, height: box.getBoundingClientRect().height };
  }, [css, html]);
  // The first and the last device column with ink of each line.
  async function ink(height) {
    const clip = { x: 0, y: 0, width: 360, height };
    const png = (await tab.screenshot({ clip })).toString('base64');
    return tab.evaluate(async ([png, rows]) => {
      const image = new Image(); image.src = 'data:image/png;base64,' + png; await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const { data, width } = context.getImageData(0, 0, image.width, image.height);
      return Array.from({ length: image.height / rows }, (_, line) => {
        let first = width, last = -1;
        for (let at = line * rows * width; at < (line + 1) * rows * width; at++) if (data[at * 4 + 1] < 128) {
          first = Math.min(first, at % width); last = Math.max(last, at % width);
        }
        return `${first}..${last}`;
      }).join(' ');
    }, [png, LINE * SCALE]);
  }
  console.log(`Chromium ${browser.version()}, devicePixelRatio ${await tab.evaluate('devicePixelRatio')}`);
  console.log('advances', (await show('width:max-content', WORD)).advances.join(' '));
  for (const width of [100, 120]) for (const wrap of ['normal', 'break-word', 'anywhere']) for (const [name, html] of [['plain', WORD], ['colored', COLORED]]) {
    const { letters, height } = await show(`width:${width}px;overflow-wrap:${wrap}`, html);
    console.log(`${width}px, ${wrap}, ${name}: ${letters} letters, ink ${await ink(height)}`);
  }
  await browser.close();
})();
