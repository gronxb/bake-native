// Which of two overlapping boxes Chromium paints on top when only the `order` of their plain wrappers differs.
// node order-paint.mjs <folder with playwright-core> <chrome-headless-shell>
// Without `order` the later box B is on top. If the `order` counts, A is: with 2 on A, and with -1 on B.
import { createRequire } from 'node:module';

const [folder, executablePath] = process.argv.slice(2);
const { chromium } = createRequire(`${folder}/`)('playwright-core');
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 300, height: 400 } });
console.log('Chromium', browser.version());

const flex = 'display:flex;flex-direction:column;';
const box = (id, css) =>
  `<div id="${id}" style="${css};width:50px;height:50px;background:${id === 'A' ? 'rgb(255,0,0)' : 'rgb(0,0,255)'}"></div>`;
const context = `${flex}position:relative;z-index:0;width:300px;height:300px`;
const scroller = `${flex}overflow:auto;width:100px;height:100px`;
const at = 'top:0;left:0';
const cases = {
  'positioned boxes, wrappers are flex items of the context': [context, '', `position:absolute;${at}`],
  'z-index 2, wrappers are flex items of the context': [context, '', `position:absolute;${at};z-index:2`],
  'positioned boxes, one plain flex box between': [context, flex, `position:absolute;${at}`],
  'fixed boxes in a scroller, painted by the page': [scroller, '', `position:fixed;${at}`],
  'fixed boxes in a scroller, z-index 2': [scroller, '', `position:fixed;${at};z-index:2`],
  'control: the wrappers are positioned': [context, 'wrapper', `position:absolute;${at}`],
  // No wrapper: the `order` is on the box itself.
  'own order: absolute': [context, 'self', `position:absolute;${at}`],
  'own order: absolute, z-index 2': [context, 'self', `position:absolute;${at};z-index:2`],
  'own order: fixed, z-index 2': [context, 'self', `position:fixed;${at};z-index:2`],
  'own order: relative, z-index 2': [context, 'self', 'position:relative;z-index:2'],
};
for (const [name, [outer, between, css]] of Object.entries(cases)) {
  const row = { name };
  for (const order of [0, 2, -1]) {
    const wrap = (id, value) => {
      // The negative margin puts two relative boxes at the same place in either order.
      if (between === 'self') return box(id, `${css};order:${value};margin-bottom:-50px`);
      const own = between === 'wrapper' ? 'position:absolute;top:0;left:0;' : '';
      return `<div style="${own}order:${value};width:60px;height:20px">${box(id, css)}</div>`;
    };
    const inside = (order < 0 ? wrap('A', 0) + wrap('B', order) : wrap('A', order) + wrap('B', 0));
    await page.setContent(`<!doctype html><body style="margin:0;${flex}"><div style="${outer}">${
      between === flex ? `<div style="${flex}">${inside}</div>` : inside
    }</div>`);
    const hit = await page.evaluate(() => document.elementFromPoint(25, 25)?.id ?? null);
    const png = await page.screenshot({ clip: { x: 25, y: 25, width: 1, height: 1 } });
    const pixel = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(1, 1).getContext('2d');
      canvas.drawImage(image, 0, 0);
      const [r, , b] = canvas.getImageData(0, 0, 1, 1).data;
      return r > 200 ? 'A' : b > 200 ? 'B' : `${r},${b}`;
    }, png.toString('base64'));
    row[`order ${order}`] = { painted: pixel, hit };
  }
  console.log(JSON.stringify(row));
}
await browser.close();
