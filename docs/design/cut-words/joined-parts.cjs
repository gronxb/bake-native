// What Chromium paints when a color, a box or a space begins inside a word of joined letters. Device scale 3, 60px.
// Command: PW=<path of playwright> FONT=<BakeParityArabic-Regular.ttf> node joined-parts.cjs
const { chromium } = require(process.env.PW);
const font = require('node:fs').readFileSync(process.env.FONT, 'base64');
const M = '\u0645', H = '\u062D', D = '\u062F', L = '\u0644', A = '\u0627', U = '\u064F', B = '\u0628';
const WORDS = [
  ['meem|hah-meem|dal', [M, H + M, D]], ['meem|hah-meem-dal', [M, H + M + D]],
  ['lam|alef', [L, A]], ['beh-lam|alef', [B + L, A]], ['lam-alef whole', ['', L + A]],
  ['meem|damma|hah', [M, U, H]], ['meem-damma|hah', [M + U, H]], ['Latin + word', ['AV ' + M, H + M, D + ' AV']],
];
const STYLES = { color: 'color:#c00', background: 'color:#c00;background:#cfc', padding: 'color:#c00;padding:0 4px', bold: 'color:#c00;font-weight:700', size: 'color:#c00;font-size:70px' };
(async () => {
  const browser = await chromium.launch(), S = 3;
  const page = await browser.newPage({ deviceScaleFactor: S });
  console.log('Chromium', browser.version());
  await page.setContent(`<style>@font-face{font-family:P;src:url(data:font/ttf;base64,${font});font-weight:100 900}body{margin:0}
    div{position:absolute;left:20px;top:20px;white-space:nowrap;line-height:120px;color:#111}</style>`);
  await page.evaluate((w) => document.fonts.load('60px P', w), M + H + D);
  const show = async (family, spacing, html) => {
    const found = await page.evaluate(([f, s, h]) => {
      document.querySelector('div')?.remove();
      const d = document.createElement('div'); d.style.font = `60px/120px ${f}`; d.style.letterSpacing = s; d.innerHTML = h; document.body.append(d);
      const left = d.getBoundingClientRect().left, parts = [];
      const walk = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); parts.push([+(b.left - left).toFixed(2), +b.width.toFixed(2)]); }
      return { width: +d.getBoundingClientRect().width.toFixed(2), parts };
    }, [family, spacing, html]);
    const png = (await page.screenshot({ clip: { x: 0, y: 0, width: 420, height: 160 } })).toString('base64');
    const ink = await page.evaluate(async ([s, S]) => {
      const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode();
      const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }), x = c.getContext('2d'); x.drawImage(i, 0, 0);
      const d = x.getImageData(0, 0, i.width, i.height).data; const dark = [1e9, -1], red = [1e9, -1]; const mask = [];
      for (let p = 0; p < d.length; p += 4) { const X = (p / 4) % i.width; const on = d[p + 1] < 110; mask.push(on ? 1 : 0); if (!on) continue; const t = d[p] > 120 ? red : dark; t[0] = Math.min(t[0], X); t[1] = Math.max(t[1], X); }
      const at = (r) => r[1] < 0 ? '-' : r.map((v) => +(v / S - 20).toFixed(1)).join('..');
      const other = window.whole; window.whole = window.keep ? mask : other; const diff = other && !window.keep ? mask.reduce((n, v, k) => n + (v !== other[k]), 0) : 0;
      return { dark: at(dark), red: at(red), diff, count: mask.reduce((a, b) => a + b, 0) };
    }, [png, S]);
    return { ...found, ...ink };
  };
  for (const [name, family] of [['Bake Parity Arabic', 'P'], ['Arial', 'Arial'], ['Times New Roman', "'Times New Roman'"], ['Segoe UI', "'Segoe UI'"]])
    for (const spacing of ['0px', '3px'])
      for (const [word, parts] of WORDS) {
        await page.evaluate(() => { window.keep = true; });
        const whole = await show(family, spacing, parts.join(''));
        await page.evaluate(() => { window.keep = false; });
        for (const [style, css] of Object.entries(spacing === '0px' && name !== 'Segoe UI' ? STYLES : { color: STYLES.color })) {
          const html = parts.map((t, i) => (i === 1 ? `<span style="${css}">${t}</span>` : t)).join('');
          const got = await show(family, spacing, html);
          console.log(`${name} ${spacing} ${word} ${style}: ${whole.width} -> ${got.width} parts ${JSON.stringify(got.parts)} dark ${got.dark} red ${got.red} other pixels ${got.diff} of ${whole.count}`);
        }
      }
  await browser.close();
})();
