// Chromium's numbers for #492, #507, #517, #1037 at six scales, in units of 1/64 device px.
// Command: PW=<path of playwright> FONT=<BakeParitySans-Regular.ttf> node chromium.cjs. One browser per scale, started with --force-device-scale-factor.
const { chromium } = require(process.env.PW);
const font = require('fs').readFileSync(process.env.FONT).toString('base64');
const SCALES = [1, 1.5, 2, 2.625, 3, 4];
const INSETS = [0.35, 2.4, 7.77, 33.3, 77.7, -2.4];
const SIZES = [30, 37.0182, 36.98, 19.0667, 13.3333, 11.111];
async function measure(scale) {
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + scale] });
  const tab = await (await browser.newContext({ viewport: null })).newPage();
  await tab.setContent(`<!doctype html><style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})}body{margin:0;font-family:P}*{box-sizing:content-box}</style><body>`);
  const out = await tab.evaluate(async ([INSETS, SIZES]) => {
    await document.fonts.load('16px P');
    const s = devicePixelRatio, u = 64 * s, body = document.body;
    const make = (parent, tag, css) => { const e = document.createElement(tag); e.style.cssText = css; parent.append(e); return e; };
    const rect = (e) => e.getBoundingClientRect();
    // #1037: a box of 10 x 10 px in one of 300 x 200 px, each inset alone.
    const insets = {};
    const outer = make(body, 'div', 'position:absolute;left:0;top:0;width:300px;height:200px');
    for (const v of INSETS) insets[v] = ['left', 'top', 'right', 'bottom'].map((side) => {
      const e = make(outer, 'div', `position:absolute;width:10px;height:10px;${side}:${v}px`), r = rect(e);
      e.remove(); return Math.round((side === 'left' || side === 'right' ? r.left : r.top) * u * 100) / 100;
    });
    // #492: two boxes and a gap of 6 px in a row of its own content's width. 130..189 and 122..181 device px.
    let wraps = 0;
    const row = make(body, 'div', 'position:absolute;left:0;top:0;width:max-content;display:flex;flex-wrap:wrap;gap:6px');
    const [a, b] = [0, 1].map(() => make(row, 'div', 'height:10px;flex-shrink:1'));
    for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) { a.style.width = (130 + i) / s + 'px'; b.style.width = (122 + j) / s + 'px'; if (rect(b).top !== rect(a).top) wraps++; }
    a.style.width = '88.667px'; b.style.width = '62.667px';
    const fields = [rect(a).top, rect(b).top, rect(row).width * u];
    // #517: 200 letters `x` of 1020/2048 em: the width gives the size of the font in device px.
    const sizes = SIZES.map((px) => { const e = make(body, 'span', `position:absolute;white-space:nowrap;font-size:${px}px`); e.textContent = 'x'.repeat(200); const w = rect(e).width * s; e.remove(); return [px, +(px * s).toFixed(4), +(w / 200 / 1020 * 2048).toFixed(4)]; });
    // #507: `n` letters `x` at 16 device px are n * 7.96875 device px wide; 32 of them are 255.
    const field = [32, 64, 96, 128, 160, 192, 224, 256, 33, 34].map((n) => {
      const css = `position:absolute;font:${16.004 / s}px P;`;
      const t = make(body, 'span', css + 'white-space:nowrap'); t.textContent = 'x'.repeat(n);
      const f = make(body, 'input', css + 'field-sizing:content;border:0;padding:0;margin:0'); f.value = 'x'.repeat(n);
      const r = [n * 7.96875, +(rect(t).width * s).toFixed(4), +(rect(f).width * s).toFixed(4)]; t.remove(); f.remove(); return r;
    });
    return { s, insets, wraps, fields, sizes, field };
  }, [INSETS, SIZES]);
  out.version = browser.version(); await browser.close(); return out;
}
Promise.all(SCALES.map(measure)).then((r) => { require('fs').writeFileSync('chromium.json', JSON.stringify(r)); for (const o of r) console.log(JSON.stringify(o)); });
