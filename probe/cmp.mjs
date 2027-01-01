// cmp.mjs <folder> <texts.json> <font>: repair and old head against the parent and Chromium, row by row. Fails when the repair has another line or the control shows none.
import fs from 'node:fs'; const [dir, tf, font] = process.argv.slice(2); const texts = JSON.parse(fs.readFileSync(tf, 'utf8')), cr = JSON.parse(fs.readFileSync(`${dir}/chrome.json`, 'utf8')).rows;
const read = tree => { const o = new Map(); for (const l of fs.readFileSync(`${dir}/${tree}.txt`, 'utf8').split(/\r?\n/)) { const c = l.split('\t'); if (!['ROW', 'SUM', 'BUILT'].includes(c[0])) continue; if (c[1] != tree) throw Error(`${tree}.txt has a row of ${c[1]}`); if (c[0] == 'ROW') o.set(c.slice(2, 8).join('|'), [c[8], c[9]]); else console.log(font, l) } return o };
const P = read('parent'), T = { repair: read('repair'), 'old-head': read('old-head') }; if (!P.size) throw Error('no rows');
const eq = (a, c, w) => w == 'min' ? Math.abs(a - c) < 0.1 : a == c, set = s => new Set(s.split(' ')); let bad = false;
for (const [tree, M] of Object.entries(T)) { if (M.size != P.size) throw Error(`${tree} ${M.size} rows, parent ${P.size}`); const n = {}; let shown = 0;
  for (const [k, [b, full]] of P) { const [kind, way, t, mode, w, where] = k.split('|'), c = cr[[way == 'font-face-second' ? 'second' : 'one', t, mode, w].join(',')], [a, af] = M.get(k), part = w == 'min' ? 'min-content' : 'lines'; if (c === undefined) throw Error('no Chromium row ' + k);
    const q = n[`${kind} ${way} ${part}`] ??= { rows: 0, 'unlike the parent': 0, 'parent = Chromium there': 0, [`${tree} = Chromium there`]: 0, 'lost starts all in Chromium': 0 }; q.rows++;
    if (a == b && af == full) continue; q['unlike the parent']++; q['parent = Chromium there'] += eq(b, c, w); q[`${tree} = Chromium there`] += eq(a, c, w);
    if (part == 'lines') { const lost = [...set(b)].filter(x => !set(a).has(x)); q['lost starts all in Chromium'] += lost.length > 0 && lost.every(x => set(c).has(x)) }
    if (kind == 'real' && (part == 'min-content' ? way == 'font-face' : ++shown <= 4)) console.log(font, tree, 'UNLIKE', JSON.stringify({ text: texts[t], k, chromium: c, parent: b, [tree]: a })) }
  for (const [k, q] of Object.entries(n)) { console.log(font, tree, 'RESULT', k, JSON.stringify(q)); if (k.endsWith('lines') && (tree == 'repair') == (q['unlike the parent'] > 0)) { bad = true; console.log(font, tree, 'UNEXPECTED', k) } } }
// The min-content rows where the old head was nearer to Chromium: recorded only.
for (const [k, [b]] of P) { const [kind, way, t, mode, w, where] = k.split('|'); if (kind != 'real' || way != 'font-face' || w != 'min' || T['old-head'].get(k)[0] == b) continue; console.log(font, 'MIN', texts[t], mode, where, 'parent', b, 'repair', T.repair.get(k)[0], 'old head', T['old-head'].get(k)[0], 'Chromium', cr[['one', t, mode, w].join(',')]) }
if (bad) process.exitCode = 3;
