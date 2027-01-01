// node compare.mjs <truth> <par dir> <head dir> [name]: every text of every step, colors and offsets, against Chromium.
import { readFileSync as read, existsSync } from 'node:fs';
const [truthFile, A, B, name = 'head'] = process.argv.slice(2);
const truth = read(truthFile, 'utf8').trimEnd().split('\n').map(l => l.split('\t')), ch = h => h.match(/../g).map(x => parseInt(x, 16));
const near = (a, b) => { const p = ch(a), q = ch(b); return p[0] + q[0] === 0 || p.every((v, k) => Math.abs(v - q[k]) <= 1); };
const layers = s => s ? s.split(';').map(l => { const f = l.split(','); return [...f.slice(0, 3).map(Number), f[3]]; }) : [];
const hex = n => (n >>> 0).toString(16).padStart(8, '0');
// A phone view: `c<share>` is the color that the view draws the text with.
const phone = (spec, color) => layers(spec).map(l => { let c = l[3]; if (c[0] === 'c') { const a = Math.round(parseInt(color.slice(0, 2), 16) * Number(c.slice(1))); c = a.toString(16).padStart(2, '0') + color.slice(2); } else c = hex(Number(c)); return [l[0], l[1], l[2], c]; });
const same = (a, b) => a.length === b.length && a.every((l, i) => [0, 1, 2].every(k => Math.abs(l[k] - b[i][k]) < 0.01) && near(l[3], b[i][3]));
const load = (d, f) => existsSync(`${d}/${f}`) ? new Map(read(`${d}/${f}`, 'utf8').trimEnd().split('\n').map(l => l.split('\t')).flatMap(l => f[0] === 'd' ? (l[2].match(/T\d+\./g) ?? []).map(t => [[l[0], l[1], t].join(), l]) : [[l.slice(0, 2).join(), l]])) : null;
for (const f of ['ios.tsv', 'android.tsv', 'desktop.tsv']) { const a = load(A, f), b = load(B, f); if (!a || !b) { console.log(`CMP ${name} ${f} no rows`); continue; }
  const n = {}, ex = {}; let missing = 0, color = 0;
  for (const [id, k, t, kind, c, s] of truth) { const want = layers(s ?? '');
    const got = m => { const l = m.get(f[0] === 'd' ? [id, k, t].join() : [id, k].join()); if (!l) return null; if (f[0] === 'd') { if (m === b && !near(l[3], c)) color++; return layers(l[4]); } return phone(l[2], c); };
    const x = got(a), y = got(b); if (!x || !y) { missing++; continue; }
    const key = `${kind} ${same(x, want) ? 'right' : 'wrong'}->${same(y, want) ? 'right' : 'wrong'}`; n[key] = (n[key] ?? 0) + 1;
    if (key.endsWith('right->wrong') || (key === 'piece wrong->wrong' || key === 'whole wrong->wrong')) (ex[key] ??= []).push(`   case ${id} step ${k} ${t} color ${c}: Chromium ${s} | from ${x.map(l => l.join())} | to ${y.map(l => l.join())}`); }
  console.log(`CMP ${name} ${f}: ${JSON.stringify(Object.fromEntries(Object.entries(n).sort()))} missing ${missing}, text color wrong ${color}`);
  for (const k in ex) console.log(k + '\n' + ex[k].slice(0, 4).join('\n')); }
