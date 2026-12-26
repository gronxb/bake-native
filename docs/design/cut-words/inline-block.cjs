// The width and the letters of a word of joined letters with a part in an inline-block, and inside one.
const { chromium } = require(process.env.PW);
const font = require('node:fs').readFileSync(process.env.FONT, 'base64');
const M = '\u0645', H = '\u062D', D = '\u062F', J = '\u200D';
(async () => {
  const b = await chromium.launch(), page = await b.newPage({ deviceScaleFactor: 3 });
  console.log('Chromium', b.version());
  await page.setContent(`<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})}body{margin:0}div{position:absolute;white-space:nowrap;font-size:60px}b{font-weight:400;display:inline-block}span{color:#c00}</style>`);
  await page.evaluate((w) => document.fonts.load('60px P', w), M + H + D);
  for (const f of ['P', 'Arial', 'Segoe UI']) for (const [n, h] of [
    ['one text', M+H+M+D], ['parts inside one inline-block', `<b>${M}<i style="font-style:normal">${H+M}</i>${D}</b>`], ['colored parts inside one inline-block', `ab <b>${M}<span>${H+M}</span>${D}</b>`], ['one text inside', `ab <b>${M+H+M+D}</b>`],
    ['a part is an inline-block', `${M}<b>${H+M}</b>${D}`], ['each part alone, added', `<b>${M}</b><b>${H+M}</b><b>${D}</b>`]])
    console.log(f, n, await page.evaluate(([f, h]) => { const d = document.createElement('div'); d.style.fontFamily = f; d.innerHTML = h; document.body.append(d); const w = d.getBoundingClientRect().width, q = [...d.querySelectorAll('b')].map((e) => +e.getBoundingClientRect().width.toFixed(2)); d.remove(); return `${w.toFixed(2)} inline-blocks ${q}`; }, [f, h]));
  await b.close();
})();
