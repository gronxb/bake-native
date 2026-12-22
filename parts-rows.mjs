// node parts-rows.mjs <run script> <a,b> <pairs> <commits per sample>: a and b in turns, AB then BA.
// The runs and the rows are fixed before the start. A run or a row without a value ends the bench with an error.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PARTS = ['total', 'rust', 'kotlin', 'text', 'paint', 'decode', 'draw', 'redraw', 'frame', 'bytes'];
// `draw` is the first draw after a commit, `redraw` a second one, `frame` a commit and its first draw together.
const OWN_BASE = ['total', 'frame'];
const NO_RATIO = ['draw', 'redraw', 'bytes'];
export const KEYS = ['plain', 'boxes'].flatMap((s) => PARTS.map((p) => `${s}.${p}`));
const PARAGRAPHS = 40;

/** Every run of the bench in its order. The side, not the name, tells the two apart: both may be the same app. */
export function plan(pairs) {
  if (!Number.isInteger(pairs) || pairs < 1) throw new Error(`the number of pairs is ${pairs}`);
  return Array.from({ length: pairs }, (_, i) => i + 1)
    .flatMap((pair) => (pair % 2 ? ['a', 'b'] : ['b', 'a']).map((side) => ({ pair, side })));
}

/** The values of one run. Every row must be there with a finite number. */
export function parse(out) {
  const line = /BENCH .* END/.exec(out)?.[0];
  if (!line) throw new Error('no BENCH line');
  const found = new Map([...line.matchAll(/(\w+\.\w+)=(\S*)/g)].map((m) => [m[1], m[2]]));
  return Object.fromEntries(KEYS.map((key) => {
    const text = found.get(key);
    if (text === undefined) throw new Error(`${key} is missing`);
    const value = text === '' ? NaN : Number(text);
    if (!Number.isFinite(value)) throw new Error(`${key} is not a finite number: "${text}"`);
    return [key, value];
  }));
}

/** [a, b] of every planned pair, found by its number. The order of `runs` has no meaning. */
export function match(runs, pairs) {
  const byRun = new Map();
  for (const run of runs) {
    const id = `${run.pair}${run.side}`;
    if (byRun.has(id)) throw new Error(`pair ${run.pair} side ${run.side} is there twice`);
    byRun.set(id, run.values);
  }
  const planned = plan(pairs);
  const missing = planned.filter((r) => !byRun.has(`${r.pair}${r.side}`));
  if (missing.length) throw new Error(`missing: ${missing.map((r) => `pair ${r.pair} side ${r.side}`).join(', ')}`);
  if (byRun.size > planned.length) throw new Error('there are runs that are not in the plan');
  return Array.from({ length: pairs }, (_, i) => [byRun.get(`${i + 1}a`), byRun.get(`${i + 1}b`)]);
}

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

/** One line for each row. `control`: both sides are the same app. */
export function report(matched, control) {
  return KEYS.map((key) => {
    const x = matched.map((p) => p[0][key] / PARAGRAPHS), y = matched.map((p) => p[1][key] / PARAGRAPHS);
    const d = y.map((v, i) => v - x[i]);
    const [lo, hi] = range(d);
    const line = `${key.padEnd(13)} ${median(x).toFixed(0)} -> ${median(y).toFixed(0)}  difference ${sign(median(d), 0)} [${sign(lo, 0)}..${sign(hi, 0)}]`;
    const [scene, part] = key.split('.');
    if (NO_RATIO.includes(part)) return line;
    const own = OWN_BASE.includes(part);
    const total = own ? x : matched.map((p) => p[0][`${scene}.total`] / PARAGRAPHS);
    const zero = x.filter((v, i) => v === 0 || total[i] === 0).length;
    if (zero) return `${line}  BASE IS 0 in ${zero} of ${x.length} pairs, no ratio`;
    const pct = d.map((v, i) => (v / total[i]) * 100);
    if (!own) return `${line}  ${sign(median(pct), 1)}% of the commit`;
    const [l, h] = range(pct);
    return `${line}  ${sign(median(pct), 1)}% [${sign(l, 1)}..${sign(h, 1)}], width ${(h - l).toFixed(1)}${control && h - l > 3 ? '  CONTROL TOO WIDE' : ''}`;
  });
}

function main([script, names, pairsArg, ...args]) {
  const [a, b] = names.split(',');
  const pairs = Number(pairsArg);
  const log = [], runs = [];
  for (const { pair, side } of plan(pairs)) {
    const name = side === 'a' ? a : b;
    const out = spawnSync('sh', [script, name, ...args], { encoding: 'utf8' }).stdout ?? '';
    log.push({ pair, side, name, out });
    writeFileSync(`parts-${a}-${b}.json`, JSON.stringify(log));
    try { runs.push({ pair, side, values: parse(out) }); }
    catch (e) { throw new Error(`pair ${pair} side ${side} (${name}): ${e.message}`); }
  }
  console.log(`${a} against ${b}, ${pairs} pairs, ${args.join(' ')} commits per sample. Per paragraph: ns, bytes for "bytes".`);
  for (const line of report(match(runs, pairs), a === b)) console.log(line);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
