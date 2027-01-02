// Instructions and host calls of one commit, five programs side by side. Fails on an empty measurement or a control that says nothing.
import { readFileSync } from 'node:fs'; const t = {}; let bad = 0; const N = ['parent', 'again', 'head', 'old', 'walk'];
for (const l of readFileSync(process.argv[2], 'utf8').trim().split('\n')) { const [c, d, n, k] = l.split(';'); (t[c] ??= {})[d] = [+n, +k]; }
console.log('row | limit | parent | parent again | second edition | third draft | parent with a walk in each commit | host calls of 20 commits');
for (const [c, r] of Object.entries(t)) { const f = c.split('|'), lim = /^(slide$|slide id|same)/.test(f[0]) ? 1 : 3, p = r.parent?.[0]; if (!N.every((d) => r[d]?.[0] > 0)) { console.log('EMPTY', c, JSON.stringify(r)); bad++; continue; }
  const q = (d) => 100 * (r[d][0] - p) / p, pc = (d) => (q(d) >= 0 ? '+' : '') + q(d).toFixed(2) + ' %'; if (Math.abs(q('again')) > 0.3) { console.log('UNSTABLE', c); bad++; }
  console.log(`COST ${c} | +${lim} % | ${Math.round(p / 20)} | ${pc('again')} | ${Math.round(r.head[0] / 20)} ${pc('head')}${q('head') > lim ? ' OVER' : ''} | ${Math.round(r.old[0] / 20)} ${pc('old')}${q('old') > lim ? ' OVER' : ''} | ${pc('walk')} | ${N.map((d) => r[d][1]).join(' ')}`); }
const big = t['slide|1000|plain|1|0']; if (!(big?.walk[0] > big?.parent[0] * 1.03)) { console.log('THE CONTROL IS NOT SEEN'); bad++; }
console.log('rows', Object.keys(t).length, 'bad', bad); process.exit(bad ? 1 : 0);
