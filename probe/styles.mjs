// styles.mjs <pages.json> <styles.json>: the computed values and boxes that Chromium has at each step (no picture), with every state as a class of the same specificity.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { createRequire } from 'node:module';
const req = createRequire(process.env.PW || '/v1708/tests/e2e/');
const { chromium } = req('/v1708/node_modules/.pnpm/playwright-core@1.65.1/node_modules/playwright-core'); 
const { base, pages } = JSON.parse(fs.readFileSync(process.argv[2])); const out = {};
const st = css => css.replace(/:hover/g, '.sh').replace(/:active/g, '.sa').replace(/:focus-within/g, '.sw').replace(/:focus/g, '.sf').replace(/transition:[^}]*/g, '');
const col = i => [[230, 20, 20], [20, 200, 20], [20, 20, 230], [220, 200, 20], [200, 20, 200], [20, 200, 200], [20, 20, 20], [240, 130, 20], [130, 130, 130], [120, 20, 120]][i];
const b = await chromium.launch({ executablePath: '/usr/local/bin/chrome-nosandbox' });
console.error(b.version());
const pg = await b.newPage({ viewport: { width: 240, height: 200 } });
await pg.setContent('<!doctype html><style id=a></style><style>html,body{background:#fff}body{min-height:0}::-webkit-scrollbar{display:none}</style><body>');
await pg.evaluate(() => { window.S = {};
  window.load = (css, nodes, cols) => { a.textContent = css; document.body.replaceChildren(); S = { css, nodes, els: [], c: nodes.map(n => n.c), st: {}, op: {}, tr: {}, s: nodes.map(n => n.s), sc: {} };
    nodes.forEach((n, i) => { const e = document.createElement('div'); e.dataset.i = i; (n.p < 0 ? document.body : S.els[n.p]).append(e); S.els.push(e); e._bg = n.b ? `rgb(${cols[i]})` : ''; }); show(); };
  window.show = () => { S.els.forEach((e, i) => { e.className = S.c[i]; e.style.cssText = S.s[i]; if (e._bg) e.style.background = e._bg; if (i in S.op) e.style.opacity = S.op[i]; if (i in S.tr) e.style.transform = `translateX(${S.tr[i]}px)`; });
    for (const [k, c] of [['hover', 'sh'], ['active', 'sa'], ['focus', 'sw']]) for (let e = S.els[S.st[k] ?? -1]; e && e !== document.body; e = e.parentElement) e.classList.add(c);
    S.els[S.st.focus ?? -1]?.classList.add('sf'); for (const i in S.sc) { S.els[i].scrollTop = S.sc[i]; } };
  window.step = (x, css) => { if (x.k === 'class') S.c[x.n] = x.v; else if (x.k === 'style') S.s[x.n] = x.v; else if (['hover', 'active', 'focus'].includes(x.k)) S.st[x.k] = x.n;
    else if (x.k === 'dop') S.op[x.n] = x.v; else if (x.k === 'dtr') S.tr[x.n] = x.v; else if (x.k === 'move') a.textContent += `.n${x.n}{margin-left:${x.v}px}`; else if (x.k === 'sheet') a.textContent += css;
    else if (x.k === 'scroll' && ['auto', 'scroll'].includes(getComputedStyle(S.els[x.n]).overflowY)) S.sc[x.n] = x.v; else if (x.k === 'calm') S.c = S.c.map(c => c + ' calm'); show(); };
  window.read = () => S.els.map(e => { const c = getComputedStyle(e); return [+c.opacity < 1 || c.transform !== 'none' || c.filter !== 'none' || c.isolation === 'isolate' || c.backdropFilter !== 'none' ? 1 : 0, c.transform !== 'none' || c.filter !== 'none' || c.backdropFilter !== 'none' ? 1 : 0, c.zIndex === 'auto' ? null : +c.zIndex, { static: 0, relative: 1, absolute: 2 }[c.position], c.overflowX === 'visible' ? 0 : 1, c.overflowY === 'visible' ? 0 : 1, c.display === 'flex' ? 1 : 0, c.pointerEvents === 'none' ? 1 : 0]; }); });

for (const p of pages) { const rows = [];
  await pg.evaluate(([c, n, k]) => load(c, n, k), [st(base + p.css), p.nodes, p.nodes.map((_, i) => col(i))]);
  for (const x of [{ k: 'start' }, ...p.steps]) { const r = await pg.evaluate(([x, c]) => { if (x.k !== 'start') step(x, c); return read(); }, [x, st(x.k === 'sheet' ? x.v : '')]);
    rows.push(r); }
  out[p.id] = rows; }
await b.close(); fs.writeFileSync(process.argv[3], zlib.gzipSync(JSON.stringify(out)));
