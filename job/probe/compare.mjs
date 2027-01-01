// compare.mjs <pages> <expected.gz> <parent.jsonl> <head.jsonl>
import fs from 'node:fs'; import zlib from 'node:zlib';
const [P, E, A, B] = process.argv.slice(2); const { pages } = JSON.parse(fs.readFileSync(P)); const ex = JSON.parse(E.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(E)) : fs.readFileSync(E));
const load = f => Object.fromEntries(fs.readFileSync(f, 'utf8').trim().split('\n').map(l => { const o = JSON.parse(l); return [o.id, o.rows]; })); const a = load(A), b = load(B);
const T = {}, bad = {}, add = (g, k, n = 1) => { (T[g] ??= { rr: 0, wr: 0, rw: 0, ww: 0 })[k] += n; };
const calls = {}, more = [], fresh = { parent: {}, head: {} }, fex = {}; let lay = 0, rows = 0, ctl = 0, pts = 0, ctlp = 0;
for (const p of pages) { const e = ex[p.id], x = a[p.id], y = b[p.id]; const cls = p.nodes.map(n => n.c); let sheet = ''; const st = { hover: -1, active: -1, focus: -1 }; const seq = ['start', ...p.steps.map(s => s)]; let hx = false;
  const other = ex[pages[(p.id + 1) % pages.length].id];
  seq.forEach((s, j) => { if (j) { if (s.k === 'class') cls[s.n] = s.v; if (s.k in st) st[s.k] = s.n; }
    rows++; hx = cls.some(c => / hx( |$)/.test(c)); const q = e[j], m = x[j], n = y[j];
    if (q.q.some((r, i) => r.some((v, k) => Math.abs(v - m.r[i][k]) > .6))) lay++;
    const g0 = n.t ? 'touch' : st.hover >= 0 || st.active >= 0 || st.focus >= 0 ? 'state' : n.late ? 'direct' : 'rest'; const g = (hx ? 'overflow-x clip: ' : '') + (p.zs ? 'z-index on static: ' : '') + g0;
    for (const w of ['h', 's']) q[w].forEach((v, i) => { const r = m[w][i] === v, t = n[w][i] === v, k = (r ? 'r' : 'w') + (t ? 'r' : 'w'); add(g + (w === 'h' ? ' | hit' : ' | shown'), k); pts++; if (other[Math.min(j, other.length - 1)][w][i] !== n[w][i]) ctl++;
      if (k === 'rw') { const key = g + w; (bad[key] ??= []).some(o => o.p === p && o.j === j) || bad[key].push({ p, j, i, w, v, m: m[w][i], n: n[w][i], cls: [...cls] }); } });
    const sum = c => Object.values(c).reduce((u, v) => u + v, 0), kind = j ? s.k : 'start'; const c = calls[kind] ??= { n: 0, parent: {}, head: {}, more: 0, less: 0, moreNoLift: 0 }; c.n++;
    for (const [o, r] of [['parent', m], ['head', n]]) { for (const k in r.c) c[o][k] = (c[o][k] ?? 0) + r.c[k]; }
    if (sum(n.c) > sum(m.c)) { c.more++; const was = j ? y[j - 1].l : 0; if (!n.l && !was) { c.moreNoLift++; if (more.length < 12) more.push({ id: p.id, j, k: kind, m: m.c, n: n.c, cls: [...cls] }); } } else if (sum(n.c) < sum(m.c)) c.less++;
    for (const [o, r] of [['parent', m], ['head', n]]) if (!r.t) { const k = g0 + (kind === 'calm' ? ' (calm)' : ''); const f = fresh[o][k] ??= { n: 0, hit: 0, shown: 0, tree: 0 }; f.n++; f.hit += !!r.fh; f.shown += !!r.fs; f.tree += !!r.ft; if (o === 'head' && (r.ft || r.fs || r.fh)) (fex[k] ??= []).push({ p, j, cls: [...cls], ft: r.ft, parentToo: !!(m.ft || m.fs || m.fh) }); }
  }); }
console.log('pages', pages.length, 'steps', rows, 'points', pts, 'steps with another layout than Chromium', lay, '| wrong control (values of another page) differs at', ctl);
console.table(T); const tot = { rr: 0, wr: 0, rw: 0, ww: 0 }; for (const g in T) if (!g.startsWith('touch') && !g.includes(': touch')) for (const k in tot) tot[k] += T[g][k]; console.log('without touches', tot);
console.log('calls by step'); for (const k in calls) console.log(k, JSON.stringify(calls[k]));
const same = { parent: {}, head: {} }; for (const p of pages) for (const [o, d] of [['parent', a], ['head', b]]) for (const r of d[p.id]) for (const k in r.again ?? {}) same[o][k] = (same[o][k] ?? 0) + r.again[k]; console.log('setters with the value the view already has', JSON.stringify(same));
console.log('more calls with nothing lifted:'); more.forEach(m => console.log(JSON.stringify(m)));
console.log('sequence against a fresh page (no browser)'); console.table(fresh.parent); console.table(fresh.head);
const show = o => `#${o.p.id} step ${o.j}/${o.p.steps.length} ` + o.p.nodes.map((n, i) => `${i}<${n.p} [${o.cls[i].replace(/ ?calm/g, '')}]${n.s ? ' {' + n.s + '}' : ''}${n.b ? '' : ' nobg'}`).join('; ') + ' || ' + o.p.steps.slice(0, o.j).map(s => s.k + (s.n ?? '') + (s.k === 'class' ? '' : ':' + (s.v ?? ''))).join(',');
for (const k in bad) { console.log('RIGHT->WRONG', k, bad[k].length, 'steps,', new Set(bad[k].map(o => o.p.id)).size, 'pages'); bad[k].sort((u, v) => u.p.nodes.length - v.p.nodes.length || u.j - v.j).slice(0, 8).forEach(o => console.log('  ', `point ${o.i % 9},${Math.floor(o.i / 9)} chromium ${o.v} parent ${o.m} head ${o.n}`, show(o))); }
for (const k in fex) { const l = fex[k].filter(o => !o.parentToo); console.log('FRESH DIFFERS at the head only', k, l.length); l.sort((u, v) => u.p.nodes.length - v.p.nodes.length || u.j - v.j).slice(0, 5).forEach(o => console.log('  ', show(o), JSON.stringify(o.ft))); }
