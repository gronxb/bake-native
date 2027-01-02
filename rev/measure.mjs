// node measure.mjs <browser> <pages.txt> <page.css> : the side of each text in Chromium, in the form of expect.tsv. Each step is laid out as
// a page of its own. A text and a paragraph: the box of their glyphs. A field: its computed value, for its glyphs have no boxes for a script.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'; import { execFileSync } from 'node:child_process'; import { join } from 'node:path';
const [, , browser, pages, sheet] = process.argv; const dir = mkdtempSync(join(process.env.TMPDIR ?? '.', 'measure-'));
const run = (text, css) => { // in the page
  const out = [], dash = (v) => (v === '-' ? '' : v); let els, set, id, step;
  const show = () => { const nodes = []; const root = document.createElement('div'); root.style.cssText = 'width:400px'; document.body.append(root);
    for (const e of els) { const n = document.createElement({ b: 'div', i: 'input', a: 'textarea', s: 'span' }[e.k] ?? 'div'); if (e.k === 'b') n.setAttribute('data-v', '');
      if (css) { if (e.c) n.className = e.k === 'b' || e.k === 's' ? e.c : `w ${e.c}`; else if (e.k !== 'b' && e.k !== 's') n.className = 'w'; } else if (e.k !== 'b' && e.k !== 's') n.style.width = '200px';
      if (e.a) n.style.textAlign = e.a; if (e.ds) n.style.direction = e.ds; if (e.da) n.setAttribute('dir', e.da);
      if (e.k === 't') n.textContent = 'words'; if (e.k === 'h') n.textContent = 'אבגד'; if (e.k === 's') n.textContent = 'span';
      if (e.k === 'p') { const a = document.createElement('span'), b = document.createElement('span'); a.textContent = 'words'; b.textContent = 'x'; b.style.cssText = 'display:inline-block;width:10px;height:10px'; n.append(a, b); }
      if (e.k === 'i' || e.k === 'a') n.style.cssText += ';border:0;padding:0;margin:0'; (e.p < 0 ? root : nodes[e.p]).append(n); nodes.push(n); }
    els.forEach((e, i) => { if (e.k === 'b' || e.k === 's') return; const n = nodes[i], c = getComputedStyle(n), rtl = c.direction === 'rtl'; let side;
      if (e.k === 'i' || e.k === 'a') side = { left: 'L', right: 'R', center: 'C', end: rtl ? 'L' : 'R' }[c.textAlign.replace('-webkit-', '')] ?? (rtl ? 'R' : 'L');
      else { const r = document.createRange(); r.selectNodeContents(n); const q = [...r.getClientRects()].filter((x) => x.width), b = n.getBoundingClientRect(); const l = Math.min(...q.map((x) => x.left)) - b.left, z = b.right - Math.max(...q.map((x) => x.right)); side = Math.abs(l - z) < 1.5 ? 'C' : Math.abs(l) < 1 ? 'L' : Math.abs(z) < 1 ? 'R' : '?'; }
      out.push([set, id, step, i, e.k, side, c.textAlign, c.direction].join('\t')); }); root.remove(); };
  for (const l of text.split('\n')) { const w = l.split(' ');
    if (w[0] === 'page') { els = []; set = w[1]; id = w[2]; step = 0; } else if (w[0] === 'n') els.push({ p: +w[2], k: w[3], c: dash(w.slice(4, -3).join(' ')), a: dash(w.at(-3)), ds: dash(w.at(-2)), da: dash(w.at(-1)) });
    else if (w[0] === 'set') els[w[1]][{ class: 'c', align: 'a', dirstyle: 'ds', dirattr: 'da' }[w[2]]] = dash(w.slice(3).join(' ')); else if (w[0] === 'commit') { show(); step++; } }
  document.body.textContent = out.join('\n'); };
// PREFIX=1: for a browser that knows `match-parent` only with its prefix.
const all = readFileSync(pages, 'utf8').split(/^(?=page )/m); const rows = []; console.error(execFileSync(browser, ['--version']).toString().trim());
for (const css of [1, 0]) { const part = all.filter((x) => x.split('\n')[0].endsWith(` ${css}`)); for (let i = 0; i < part.length; i += 400) { const f = join(dir, 'p.html');
  writeFileSync(f, `<!doctype html><meta charset=utf-8><style>body{margin:0;white-space:normal}[data-v]{display:flex;flex-direction:column;box-sizing:border-box}${css ? readFileSync(sheet, 'utf8').replace('text-align: match-parent', `text-align: ${process.env.PREFIX ? '-webkit-' : ''}match-parent`) : ''}</style><body><script>(${run})(${JSON.stringify(part.slice(i, i + 400).join('').replaceAll(' match-parent ', ' PREFIXmatch-parent ').replaceAll(' match-parent\n', ' PREFIXmatch-parent\n').replaceAll('PREFIX', process.env.PREFIX ? '-webkit-' : ''))},${css})</script>`);
  const html = execFileSync(browser, ['--headless', '--no-sandbox', '--disable-gpu', '--dump-dom', `file://${f}`], { maxBuffer: 1 << 28 }).toString(); rows.push(html.match(/<body>([\s\S]*?)<\/body>/)[1].trim()); } }
rmSync(join(dir, 'p.html')); console.log(rows.join('\n'));
