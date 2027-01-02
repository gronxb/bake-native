// Instructions and host calls of one commit, six programs side by side. Fails on an empty measurement or a control that says nothing.
import { readFileSync } from 'node:fs'; const t = {}; let bad = 0; const N = ['parent', 'again', 'head', 'old', 'walk', 'work'];
for (const l of readFileSync(process.argv[2], 'utf8').trim().split('\n')) { const [c, d, n, k] = l.split(';'); ((t[c] ??= {})[d] ??= []).push([+n, +k]); }
const mid = (a) => a.map((x) => x[0]).sort((x, y) => x - y)[a.length >> 1]; const spread = {};
for (const c in t) for (const d in t[c]) { const a = t[c][d]; if (a.length !== 5 || a.some((x) => !(x[0] > 0))) { t[c][d] = [0, 0]; continue; } (spread[c] ??= {})[d] = 100 * (Math.max(...a.map((x) => x[0])) / Math.min(...a.map((x) => x[0])) - 1); t[c][d] = [mid(a), a[0][1]]; }
console.log('row | limit | parent | parent again | second edition | third draft | parent with a walk in each commit | and with more work for each element | host calls of 20 commits');
for (const [c, r] of Object.entries(t)) { const f = c.split('|'), lim = /^(slide$|slide id|same)/.test(f[0]) ? 1 : 3, p = r.parent?.[0]; if (!N.every((d) => r[d]?.[0] > 0)) { console.log('EMPTY', c, JSON.stringify(r)); bad++; continue; }
  const q = (d) => 100 * (r[d][0] - p) / p, pc = (d) => (q(d) >= 0 ? '+' : '') + q(d).toFixed(2) + ' %'; if (Math.abs(q('again')) > 0.3) { console.log('UNSTABLE', c); bad++; }
  console.log(`COST ${c} | +${lim} % | ${Math.round(p / 20)} | ${pc('again')} | ${Math.round(r.head[0] / 20)} ${pc('head')}${q('head') > lim ? ' OVER' : ''} | ${Math.round(r.old[0] / 20)} ${pc('old')}${q('old') > lim ? ' OVER' : ''} | ${pc('walk')} | ${pc('work')} | ${N.map((d) => r[d][1]).join(' ')}| spread ${N.map((d) => spread[c][d].toFixed(2)).join(' ')}`); }
// Written before the measurement: [row, program, from %, to %].
for (const [c, d, from, to] of [['slide|1000|press|1|0', 'walk', 30, 1e9], ['slide|1000|plain|1|0', 'walk', 1, 3], ['slide|1000|plain|1|0', 'work', 3, 1e9]]) { const r = t[c], x = 100 * (r?.[d]?.[0] / r?.parent?.[0] - 1), ok = x >= from && x <= to; console.log(`CONTROL ${c} ${d}: expected ${from} to ${to > 1e8 ? 'more' : to} %, measured ${x.toFixed(2)} % ${ok ? 'seen' : 'NOT SEEN'}`); if (!ok) { console.log('THE CONTROL IS NOT SEEN'); bad++; } }
console.log('rows', Object.keys(t).length, 'bad', bad); process.exit(bad ? 1 : 0);
