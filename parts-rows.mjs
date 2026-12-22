// node parts-rows.mjs <run script> <a,b> <pairs> <commits per sample>: a and b in turns, AB then BA.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [script, names, pairsArg, ...args] = process.argv.slice(2);
const [a, b] = names.split(',');
const pairs = Number(pairsArg);
const PARTS = ['total', 'rust', 'kotlin', 'text', 'paint', 'decode', 'draw', 'bytes'];
const KEYS = ['plain', 'boxes'].flatMap((s) => PARTS.map((p) => `${s}.${p}`));
const log = [], got = [];
function one(name) {
  const out = spawnSync('sh', [script, name, ...args], { encoding: 'utf8' }).stdout ?? '';
  log.push([name, out]);
  const line = /BENCH .* END/.exec(out)?.[0];
  if (!line) return null;
  const v = Object.fromEntries([...line.matchAll(/(\w+\.\w+)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  return KEYS.every((k) => k in v) ? v : null;
}
for (let i = 0, failed = 0; got.length < pairs; i++) {
  let x, y;
  if (i % 2) { y = one(b); x = one(a); } else { x = one(a); y = one(b); }
  if (x && y) got.push([x, y]);
  else { console.log('pair', i, 'has no result'); if (++failed > 5) throw new Error('six pairs without a result'); }
}
writeFileSync(`parts-${a}-${b}.json`, JSON.stringify(log));
const sorted = (v) => [...v].sort((p, q) => p - q);
const median = (v) => { const s = sorted(v), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
// The sorted differences between which the true median lies with at least 95% certainty.
function range(v) {
  const s = sorted(v), n = s.length;
  let p = 0.5 ** n, tail = p, k = 0;
  while (k + 1 < n / 2) { p = (p * (n - k)) / (k + 1); if (tail + p > 0.025) break; tail += p; k++; }
  return [s[k], s[n - 1 - k]];
}
const sign = (v, d) => (v >= 0 ? '+' : '') + v.toFixed(d);
console.log(`${a} against ${b}, ${got.length} pairs, ${args.join(' ')} commits per sample. Per paragraph: ns, bytes for "bytes".`);
for (const key of KEYS) {
  const x = got.map((p) => p[0][key] / 40), y = got.map((p) => p[1][key] / 40);
  const d = y.map((v, i) => v - x[i]);
  const total = got.map((p) => p[0][`${key.split('.')[0]}.total`] / 40);
  const [lo, hi] = range(d);
  let line = `${key.padEnd(13)} ${median(x).toFixed(0)} -> ${median(y).toFixed(0)}  difference ${sign(median(d), 0)} [${sign(lo, 0)}..${sign(hi, 0)}]`;
  if (key.endsWith('.total')) {
    const pct = d.map((v, i) => (v / x[i]) * 100), [l, h] = range(pct);
    line += `  ${sign(median(pct), 1)}% [${sign(l, 1)}..${sign(h, 1)}], width ${(h - l).toFixed(1)}${a === b && h - l > 3 ? '  CONTROL TOO WIDE' : ''}`;
  } else if (!key.endsWith('.bytes') && !key.endsWith('.draw')) {
    line += `  ${sign(median(d.map((v, i) => (v / total[i]) * 100)), 1)}% of the commit`;
  }
  console.log(line);
}
