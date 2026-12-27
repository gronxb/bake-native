// Where Chromium cuts a line that ends in "…": `white-space: nowrap; text-overflow: ellipsis` against `line-clamp`.
// Each case is a picture. It is compared with a picture of every possible rest of its text: the longest rest whose ink is
// all in the picture is what Chromium kept, and ink beyond it is the sign. A line without a sign is cut by the box.
//   PW=<playwright> FONTS=tests/e2e/parity5/fonts node docs/design/cut-words/nowrap.cjs
const { chromium } = require(process.env.PW);
const fs = require('node:fs'), dir = process.env.FONTS;
const face = (name, file) => `@font-face{font-family:${name};src:url(data:font/ttf;base64,${fs.readFileSync(`${dir}/${file}`, 'base64')})}`;
const ONE = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
const CLAMP = (n) => `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${n};overflow:hidden;`;
const MEEM = '\u0645\u062D\u0645\u062F', E = 'e\u0301\u0302', FAMILY = '👨‍👩‍👧‍👦', LIST = 'Cache the product list and more';
const CASES = [
  ['words', LIST, 120], ['a space at the cut', LIST, 99], ['long word', 'Internationalization', 100],
  ...[100, 60, 30, 8].map((width) => ['long first word', 'Internationalization of apps', width]),
  ['word, long word', 'a Internationalization', 100], ['Korean', '상품 목록을 캐시에 저장합니다. 다시 엽니다', 120],
  ['Arabic, ltr block', `${MEEM} ${MEEM} ${MEEM}${MEEM}${MEEM} ${MEEM}`, 100], ['Arabic, rtl block', `${MEEM} ${MEEM} ${MEEM}${MEEM}${MEEM} ${MEEM}`, 100, 'direction:rtl;'],
  ['Hebrew, rtl block', 'שלום לכל הילדים בגן שלום', 100, 'direction:rtl;'], ['Latin, rtl block', LIST, 120, 'direction:rtl;'],
  ['marks', `aaaaaaa${E.repeat(6)}`, 100], ['emoji', `ab ${FAMILY.repeat(12)}`, 100],
  ['box of 8px', LIST, 8], ['box of 8px, center', LIST, 8, 'text-align:center;'], ['box of 8px, right', LIST, 8, 'text-align:right;'], ['box of 22px', LIST, 22],
  ['spans', 'Cache <b>the product</b> list and more', 120], ['inline code', 'Cache <code>theProduct</code> list and more', 120],
  ['wrapping part', 'Cache <i style="font-style:normal;white-space:normal">the product list</i> and more', 120],
  ['line break in a part', 'Cache <i style="font-style:normal;white-space:pre">the\nproduct list</i> and more', 120],
  ['letter-spacing', LIST, 120, 'letter-spacing:2px;'], ['narrower letters', LIST, 120, 'letter-spacing:-1px;'], ['center', LIST, 120, 'text-align:center;'], ['right', LIST, 120, 'text-align:right;'],
];
const MODES = [['nowrap, ellipsis', ONE, 1], ['clamp 1', CLAMP(1), 1], ['clamp 1, ellipsis', CLAMP(1) + 'text-overflow:ellipsis;', 1], ['clamp 2', CLAMP(2), 2], ['clamp 1, nowrap', CLAMP(1) + 'white-space:nowrap;', 1], ['clamp 2, nowrap, ellipsis', CLAMP(2) + ONE, 1]];
(async () => {
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 700, height: 6000 } });
  console.log('Chromium ' + b.version());
  await page.setContent(`<style>${face('P', 'BakeParitySans-Regular.ttf')}${face('H', 'BakeParityHebrew-Regular.ttf')}${face('A', 'BakeParityArabic-Regular.ttf')}
    body{margin:0}.t{font:16px/24px P,H,A;color:#000;position:absolute;left:10px}code{font:inherit}</style><div id=r></div>`);
  await page.evaluate((t) => Promise.all(['P', 'H', 'A'].map((f) => document.fonts.load('16px ' + f, t))), 'a…' + MEEM + 'ש');
  for (const [name, html, width, extra = ''] of CASES) {
    console.log(`\n${name}: "${html.replace(/<[^>]*>/g, '|')}", ${width}px`);
    for (const [mode, css, line] of MODES) {
      const set = await page.evaluate(({ html, width, extra, css, line }) => {
        const r = document.getElementById('r'); r.innerHTML = '';
        const el = (style, y) => { const d = document.createElement('div'); d.className = 't'; d.style.cssText = `top:${y}px;width:${width}px;${extra}${style}`; d.innerHTML = html; r.append(d); return d; };
        const nodes = (d) => { const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT), out = []; for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n); return out; };
        el(css, 0);
        // Where the lines end without a sign.
        const plain = el(css.includes('nowrap') ? 'white-space:nowrap' : '', 200), top = plain.getBoundingClientRect().top, text = plain.textContent, lines = [];
        for (const n of nodes(plain)) for (let i = 0; i < n.length; i++) { const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + 1); const q = [...g.getClientRects()].pop(); lines.push(q ? Math.floor((q.top - top + 4) / 24) : (lines.at(-1) ?? 0)); }
        plain.remove();
        let start = lines.indexOf(line - 1); const end = lines.lastIndexOf(line - 1) + 1;
        if (start < 0) return null;
        while (text[start] === ' ') start++;
        const ends = new Set([...new Intl.Segmenter('en').segment(text)].map((s) => s.index).concat(text.length));
        const against = /direction:rtl/.test(extra) ? /^[ -~]*$/.test(text) : /^[ \u0600-\u06ff]*$/.test(text), rows = []; let y = 72;
        for (const align of /text-align/.test(extra) ? ['', 'text-align:start;'] : ['']) for (const front of against ? [false, true] : [false]) for (let k = start; k <= end; k++) {
          if (/[\udc00-\udfff]/.test(text[k] ?? '')) continue;
          const [from, to] = front ? [k, end] : [start, k], d = el(`overflow:hidden;white-space:pre;${align}`, y); let p = 0;
          for (const n of nodes(d)) {
            const a = Math.min(n.length, Math.max(0, from - p)), z = Math.max(a, Math.min(n.length, to - p)); p += n.length;
            // The letters at a cut keep the forms of the whole word.
            const joins = (i) => /[\u0620-\u064a]/.test(text[i] ?? '');
            n.data = (front && z > a && joins(from - 1) ? '\u200d' : '') + n.data.slice(a, z) + (!front && z > a && p >= to && joins(to) && joins(to - 1) ? '\u200d' : '');
          }
          rows.push({ y, shown: text.slice(from, to), front, whole: ends.has(k) }); y += 24;
        }
        return { rows, height: y, all: text.slice(start, end), more: end < text.length };
      }, { html, width, extra, css, line });
      if (!set) { console.log(`  ${mode.padEnd(26)} there is no line ${line}`); continue; }
      const shot = (await page.screenshot({ clip: { x: 0, y: 0, width: 20 + width, height: set.height } })).toString('base64');
      const got = await page.evaluate(async ({ shot, rows, line, width }) => {
        const im = new Image(); im.src = 'data:image/png;base64,' + shot; await im.decode();
        const c = new OffscreenCanvas(im.width, im.height).getContext('2d'); c.drawImage(im, 0, 0); const d = c.getImageData(0, 0, im.width, im.height).data;
        const cols = (y) => Array.from({ length: width }, (_, i) => { let s = ''; for (let j = 0; j < 24; j++) { const o = ((y + j) * im.width + 10 + i) * 4; s += String.fromCharCode(255 - Math.min(d[o], d[o + 1], d[o + 2])); } return s; });
        const own = cols((line - 1) * 24), inked = (s) => /[^\0]/.test(s);
        let best = null;
        for (const row of rows) { const p = cols(row.y), ink = p.map(inked), l = ink.indexOf(true), r = ink.lastIndexOf(true); if (l < 0) continue; if (p.every((s, i) => i < l || i > r || s === own[i]) && r - l >= (best ? best.r - best.l : 0)) best = { ...row, l, r }; }
        const o = own.map(inked); return { best, l: o.indexOf(true), r: o.lastIndexOf(true) };
      }, { shot, rows: set.rows, line, width });
      const { best } = got, sign = best && (got.l < best.l || got.r > best.r);
      const say = !best ? 'NO REST MATCHES' : `${best.front ? 'end ' : ''}"${best.shown}"${sign ? ' + sign' : ', no sign'}${best.whole ? '' : ', INSIDE A LETTER'}`;
      console.log(`  ${mode.padEnd(26)} ${say}; ink ${got.l}..${got.r}${mode.includes('nowrap') ? '' : `; the line is "${set.all}"${set.more ? '' : ', the last one'}`}`);
    }
  }
  await b.close();
})();
