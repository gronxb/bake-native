// The width of a word of joined letters whose middle letter is in an inline box, with each kind of box edge.
// Command: PW=<path of playwright> FONT=<BakeParityArabic-Regular.ttf> node box-edges.cjs
// `joined`: the word as one text. `apart`: its three parts measured alone and added. `box`: the word with the box,
// without the 8px that the edges of the box take. `parts`: the width of each part.
const { chromium } = require(process.env.PW);
const font = require('node:fs').readFileSync(process.env.FONT, 'base64');
const M = '\u0645', H = '\u062D', D = '\u062F', B = '\u0628';
const WORDS = { 'meem|hah|meem': [M, H, M], 'meem|hah-meem|dal': [M, H + M, D], 'beh|dal|meem (dal does not join meem)': [B, D, M] };
const BOXES = {
  'background only': ['background:#cfc', 0], 'border above the text': ['background:#cfc;border-top:2px solid #0a84ff', 0],
  'padding 4px left and right': ['padding:0 4px', 8], 'border 4px left and right': ['border:solid #0a84ff;border-width:0 4px', 8],
  'margin 4px left and right': ['margin:0 4px', 8], 'inline-block': ['display:inline-block', 0],
};
(async () => {
  const browser = await chromium.launch(), page = await browser.newPage({ deviceScaleFactor: 3 });
  console.log('Chromium', browser.version());
  await page.setContent(`<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})}body{margin:0}
    div{position:absolute;left:20px;top:20px;white-space:nowrap;font-size:60px;line-height:120px;direction:rtl}</style>`);
  await page.evaluate((w) => document.fonts.load('60px P', w), M + H + D);
  const show = (family, html) => page.evaluate(([f, h]) => {
    document.querySelector('div')?.remove();
    const d = document.createElement('div'); d.style.fontFamily = f; d.innerHTML = h; document.body.append(d);
    const parts = [], walk = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); parts.push(r.getBoundingClientRect().width); }
    return { width: d.getBoundingClientRect().width, parts };
  }, [family, html]);
  const f2 = (v) => v.toFixed(2);
  for (const family of ['P', 'Arial', 'Segoe UI']) for (const [word, parts] of Object.entries(WORDS)) {
    const joined = await show(family, parts.join(''));
    const color = await show(family, `${parts[0]}<span style="color:#c00">${parts[1]}</span>${parts[2]}`);
    let apart = 0;
    for (const part of parts) apart += (await show(family, part)).width;
    console.log(`${family} ${word}: joined ${f2(joined.width)}, apart ${f2(apart)}, a color only ${f2(color.width)} parts ${color.parts.map(f2)}`);
    for (const [name, [css, edges]] of Object.entries(BOXES)) {
      const got = await show(family, `${parts[0]}<span style="${css}">${parts[1]}</span>${parts[2]}`);
      console.log(`  ${name}: ${f2(got.width)}, box ${f2(got.width - edges)} parts ${got.parts.map(f2)}`);
    }
  }
  await browser.close();
})();
