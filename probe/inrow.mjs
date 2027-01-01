// inrow.mjs <rand.json> <out>: two boxes in ONE row of a List (without and with style) and in a plain View, before and after the advice. Trees that rand.json has are left out.
import fs from 'node:fs'; import { CSS } from './css.mjs'; const [, , RAND, OUT] = process.argv;
const seen = new Set(JSON.parse(fs.readFileSync(RAND)).cases.map(c => JSON.stringify(c.n))), cases = [], meta = []; let dup = 0;
for (const box of ['plist', 'List', 'View', 'rel', 'abs']) for (const d of [0, 1]) for (const first of ['Y', 'X']) for (const y of ['fixed', 'abs', 'rel', 'fixed z1']) for (const x of ['op', 'tr', 'bd', 'z1']) for (const wraps of [0, 1, 2]) for (const on of [false, true]) {
  const n = []; const put = (p, cls, tag = 'View') => n.push([p, tag, ('v ' + cls).trim(), '', 0]) - 1; let p = -1; for (let i = 0; i < d; i++) p = put(p, 'tall2');
  const l = box === 'plist' ? put(p, 'plist rel') : box === 'List' ? put(p, 'list', 'List') : put(p, box === 'View' ? 'tall2' : 'tall2 ' + box); const row = put(l, ({ plist: 'r0', List: 'row' }[box] ?? 's'));
  let X, Y, flow = 0; const up = c => /abs|fixed/.test(c) ? '' : flow++ ? 'up ' : '';
  const doY = () => { Y = put(row, `b ${up(y)}${y}`); }, doX = () => { let q = row; const u = up(''); for (let i = 0; i < wraps; i++) q = put(q, i ? 's' : 's ' + u); X = put(q, `b ${wraps ? '' : u}${x}${on ? ' rel' : ''}`); };
  first === 'Y' ? (doY(), doX()) : (doX(), doY()); const r1 = put(l, ({ plist: 'r1', List: 'row' }[box] ?? 's')); put(r1, 'b');
  const j = JSON.stringify(n); if (seen.has(j)) { dup++; continue; } seen.add(j); const k = 'o' + cases.length; cases.push({ k, n }); meta.push({ k, X, Y, box, d, first, y, x, wraps, on }); }
fs.writeFileSync(OUT, JSON.stringify({ css: CSS, cases })); fs.writeFileSync(OUT.replace('.json', '.meta.json'), JSON.stringify(meta)); console.log(cases.length, 'row trees, left out', dup);
