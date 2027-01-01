// node cmp.mjs <folder> <from> <to>: random-<from>.rows against random-<to>.rows: what was right and is wrong comes last.
import { readFileSync } from 'node:fs';
const [dir, from, to] = process.argv.slice(2), W = ['right', 'one step', 'wrong'];
const read = s => readFileSync(`${dir}/random-${s}.rows`, 'utf8').trim().split('\n').map(l => l.split(' '));
const h = read(to), p = read(from), all = new Map();
if (h.length !== p.length) { console.log('LENGTHS DIFFER', h.length, p.length); process.exit(1); }
h.forEach((r, i) => {
  const q = p[i];
  if (r.slice(0, 4).join() !== q.slice(0, 4).join() || r[6] !== q[6]) { console.log('ROWS DIFFER at', i); process.exit(1); }
  for (const [name, at] of [['phone', 4], ['desktop', 5]]) {
    const k = `${r[3]} ${name}: ${W[q[at]]} -> ${W[r[at]]}`, e = all.get(k) || { n: 0, bad: r[at] > q[at], ex: [] };
    if (e.n++ < 3) e.ex.push(`   seed ${r[0]} step ${r[1]} piece ${r[2]} want ${r[6]} ${from} ${q[at + 3]} ${to} ${r[at + 3]}`);
    all.set(k, e);
  }
});
console.log(`CLASSES of ${h.length} rows, ${from} -> ${to}`);
for (const [k, e] of [...all].sort()) if (!e.bad) console.log(e.n, k);
const bad = [...all].filter(([, e]) => e.bad);
console.log(`WORSE ${from} -> ${to}: ${bad.reduce((s, [, e]) => s + e.n, 0)} rows`);
for (const [k, e] of bad) console.log(e.n, k + '\n' + e.ex.join('\n'));
