// node judge.mjs <rows file> <head|parent|other>
import { readFileSync as r } from 'node:fs';
const X = JSON.parse(r(new URL('expected.json', import.meta.url))); const side = process.argv[3];
const got = new Map(r(process.argv[2], 'utf8').split('\n').filter((l) => l.startsWith('R\t')).map((l) => { const f = l.split('\t'); return [f[1], f.slice(2)]; }));
const eq = (a, b) => a && JSON.stringify(a) === JSON.stringify(b); const cut = (a) => a && a.map((s) => (s.length > 150 ? `${s.slice(0, 60)} ... ${s.slice(-50)}` : s)).join(' | ');
let ok = 0, no = 0, fo = 0, fbad = 0;
for (const [id, e] of Object.entries(X.named)) { const g = got.get(id); const s = eq(g, e.head); s ? ok++ : no++; let t = '';
  if (side === 'parent' && e.parent) { fo++; t = eq(g, e.parent) ? ' [as foretold for the parent]' : (fbad++, ` [NOT as foretold: ${cut(e.parent)}]`); }
  console.log(`${s ? 'same ' : 'DIFF '} ${id} => ${cut(g)}${s ? '' : `   WANT ${cut(e.head)}`}${t}`); }
for (const id of X.watch) console.log(`watch ${id} => ${cut(got.get(id))}`);
let rs = 0, bad = [], dr = 0; for (const [id, e] of Object.entries(X.random)) { const g = got.get(id); eq(g, e) ? rs++ : bad.push(id); }
for (const id of bad.slice(0, 4)) console.log(`random DIFF ${id} => ${cut(got.get(id))}   WANT ${cut(X.random[id])}`);
console.log(`SUM ${side}: named same ${ok}, different ${no}; random same ${rs}, different ${bad.length}; foretold parent rows ${fo}, wrong ${fbad}; rows read ${got.size}`);
