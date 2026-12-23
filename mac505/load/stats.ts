// Median of the paired differences (B - A) with a 95% bootstrap range, for each case. Fails on any missing or wrong run.
import { readFileSync } from 'node:fs';
const pairs = Number(process.argv[3]);
const rows = readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split(' ')).filter((r) => r[0] !== 'warmup');
const want: Record<string, string> = { base: 'other/other', one: 'other/other', ten: 'other/few' };
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
let seed = 505; const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (const c of ['base', 'one', 'ten']) {
  const side = (s: string) => Array.from({ length: pairs }, (_, i) => {
    const r = rows.filter((r) => r[0] === c && r[2] === s && Number(r[1]) === i);
    if (r.length !== 1 || r[0].length !== 7 || r[0][6] !== want[c]) throw new Error(`${c} pair ${i} side ${s}: ${JSON.stringify(r)}`);
    return r[0].slice(3, 6).map(Number);
  });
  const A = side('A'), B = side('B');
  ['first call us', 'second call us', 'peak memory kB'].forEach((name, k) => {
    const d = A.map((a, i) => B[i][k] - a[k]);
    const boot = Array.from({ length: 5000 }, () => median(d.map(() => d[Math.floor(random() * d.length)]))).sort((a, b) => a - b);
    const a = median(A.map((r) => r[k])), b = median(B.map((r) => r[k]));
    console.log(`${c.padEnd(5)}${name.padEnd(16)} A ${a.toFixed(1)}  B ${b.toFixed(1)}  B-A ${median(d).toFixed(1)} [${boot[125].toFixed(1)}, ${boot[4874].toFixed(1)}]  ${((median(d) / a) * 100).toFixed(1)}%`);
  });
}
