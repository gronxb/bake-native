// compare.mjs <truth.json> <head out> <parent out>: each answer against Chromium, for a mouse and for touch.
import { readFileSync, existsSync, readdirSync } from 'node:fs'; import { createHash } from 'node:crypto'; import { dirname } from 'node:path';
const [tf, H, P] = process.argv.slice(2); const T = JSON.parse(readFileSync(tf, 'utf8')); const Q = readFileSync(dirname(tf) + '/queries.txt', 'utf8').split('\n'); const R = readFileSync(dirname(tf) + '/rows.txt', 'utf8').split('\n'); const tap = readFileSync(dirname(tf) + '/tap.txt', 'utf8').split('\n');
const load = (d, h) => Object.fromEntries(readFileSync(`${d}/${h}.txt`, 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]));
const arr = (k, v) => (k.startsWith('m') && !k.startsWith('modal') ? [...v].map(Number) : v.split(',').map(Number)); let total = 0, bad = 0;
const tell = (host, k, want, p, h, name, quiet) => { let rw = 0, wr = 0, ww = 0; const ex = []; want.forEach((w, i) => { const a = Math.abs(p[i] - w) < 0.02, b = Math.abs(h[i] - w) < 0.02; if (a && !b) { rw++; ex.push(`RW ${name(i)} Chromium ${w} parent ${p[i]} head ${h[i]}`); } else if (!a && b) wr++; else if (!a) { ww++; ex.push(`WW ${name(i)} Chromium ${w} parent ${p[i]} head ${h[i]}`); } });
  if (h.length !== want.length || p.length !== want.length) { bad++; console.log('LENGTH', host, k, want.length, p.length, h.length); }
  console.log(`${quiet ?? ''}${host} ${k}: rows ${want.length} right->wrong ${rw} wrong->right ${wr} wrong on both ${ww}`); if (!quiet) { total += want.length; bad += rw; ex.slice(0, 4).forEach((e) => console.log('   ' + e)); } };
for (const host of ['ios', 'android', 'mock', 'callbacks', 'studio']) {
  const h = load(H, host), p = load(P, host); const phone = host === 'ios' || host === 'android';
  for (const k of Object.keys(h)) { if (/^(calls|press|stays)/.test(k)) { console.log(`${p[k] === h[k] ? 'SAME ' : 'OTHER'} ${host} ${k}\n   parent ${p[k]}\n   head   ${h[k]}`); continue; }
    const q = k.startsWith('m-') || k.startsWith('m2-'); const truth = (kind) => (k === 'hover' ? T.one.hover : k === 'tap' ? (kind === 'touch' ? T.one.tap : null) : ((t) => (q ? [...t.m].map(Number) : t.w))(T[`${kind}-${k.split('-')[1]}`]));
    const name = (i) => (k === 'hover' || k === 'tap' ? tap[i] : q ? Q[i] : `row ${i} ${R[i]}`); if ((k === 'hover' && phone) || (k === 'tap' && !phone)) continue;
    tell(host, k, truth(phone ? 'touch' : 'mouse'), arr(k, p[k] ?? h[k]), arr(k, h[k]), name);
    if (/^(m-light|page-light|modal-light)$/.test(k)) tell(host, k, truth(phone ? 'mouse' : 'touch'), arr(k, p[k]), arr(k, h[k]), name, 'CONTROL (the other pointer) '); }
  const sha = (d) => createHash('sha256').update(readFileSync(`${d}/${host}.baked`)).digest('hex').slice(0, 16); console.log(`file ${host} parent ${sha(P)} head ${sha(H)} ${sha(P) === sha(H) ? 'EQUAL' : 'DIFFERENT'}`); }
console.log(`TOTAL rows ${total}, right->wrong or broken ${bad}`);
