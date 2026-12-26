// The letters of a word of joined letters that breaks over two lines, plain and with a colored part.
const { chromium } = require(process.env.PW);
const font = require('node:fs').readFileSync(process.env.FONT, 'base64');
const M = '\u0645', H = '\u062D', D = '\u062F', J = '\u200D';
(async () => {
  const b = await chromium.launch(), page = await b.newPage({ deviceScaleFactor: 3 });
  await page.setContent(`<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font})}body{margin:0}div{font:60px/80px P;overflow-wrap:anywhere;color:#111}span{color:#c00}</style>`);
  await page.evaluate((w) => document.fonts.load('60px P', w), M + H + D);
  const show = (family, width, html) => page.evaluate(([f, w, h]) => {
    const d = document.createElement('div'); d.style.fontFamily = f; d.style.width = w; d.innerHTML = h; document.body.append(d);
    const at = d.getBoundingClientRect(), out = [], walk = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) for (let i = 0; i < n.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); out.push(`${n.data[i] === '\u200D' ? 'zwj' : n.data.codePointAt(i).toString(16)}@${Math.round((q.top - at.top) / 80)}:${(q.left - at.left).toFixed(2)}+${q.width.toFixed(2)}`); }
    d.remove(); return out.join(' ');
  }, [family, width, html]);
  for (const f of ['P', 'Arial', 'Segoe UI']) {
    console.log(f);
    for (const [n, w, h] of [['one line', '400px', M+H+M+D], ['narrow plain', '105px', M+H+M+D], ['narrow, color at the break', '105px', `${M+H}<span>${M+D}</span>`], ['narrow, color beside the break', '105px', `${M}<span>${H+M}</span>${D}`], ['first half alone', '400px', M+H], ['first half joined', '400px', M+H+J], ['second half alone', '400px', M+D], ['second half joined', '400px', J+M+D]])
      console.log('  ' + n + ': ' + await show(f, w, h));
    // One text without a color, broken inside the word, in a paragraph that also has a painted box. Each line is compared
    // as a picture with the same letters in the forms of a joined word and in those of a word's end.
    const picture = async (html, line) => {
      await page.evaluate(([f, h]) => { document.body.innerHTML = `<div style="font-family:${f};width:75px;word-break:break-all">${h}</div>`; }, [f, html]);
      return (await page.screenshot({ clip: { x: 0, y: 80 * line, width: 75, height: 80 } })).toString('base64');
    };
    const broken = `${M+H+M+D}<br><i style="background:#def">ab</i>`;
    console.log('  break-all, one text: ' + await show(f, '75px', `<p style="margin:0;word-break:break-all">${broken}</p>`));
    for (const [line, joined, alone] of [[0, M+H+J, M+H], [1, J+M+D, M+D]]) {
      const got = await picture(broken, line);
      console.log(`    line ${line + 1}: as in a joined word ${got === await picture(joined, 0)}, as a word of its own ${got === await picture(alone, 0)}`);
    }
    await page.evaluate(() => { document.body.innerHTML = ''; });
  }
  await b.close();
})();
