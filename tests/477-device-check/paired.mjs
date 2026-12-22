// Test only, for #477, never merge. Runs a base and a head command in alternating order and
// prints the median of the paired differences per value, and the same for base against itself.
//   node paired.mjs --pairs <n> --base "<command>" --head "<command>" --values a,b [--out runs.json]
// A value is read from the output as `a=1.2`, `a=12ns`, `"a":1.2` or `a: median 1.2µs`.
// Every command runs in a new process. The number of pairs is fixed in the plan before the run.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const pairs = Number(opt('--pairs'));
const names = opt('--values')?.split(',') ?? [];
const commands = { base: opt('--base'), again: opt('--base'), head: opt('--head') };
if (!Number.isInteger(pairs) || pairs < 2 || pairs % 2 || !names.length || !commands.base || !commands.head)
  throw new Error('--pairs (even), --base, --head and --values are required');

const UNIT = { s: 1e9, ms: 1e6, µs: 1e3, us: 1e3, ns: 1 };
function run(arm) {
  const r = spawnSync(commands[arm], { shell: true, encoding: 'utf8', maxBuffer: 256 << 20 });
  const text = r.stdout + r.stderr;
  if (r.status !== 0) throw new Error(`${arm} failed (${r.status}):\n${text.slice(-3000)}`);
  if (text.includes('"bakedLoaded":false')) throw new Error(`${arm}: the .baked file was refused`);
  return names.map((name) => {
    const at = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = text.match(new RegExp(`${at}"?(?:=|: ?(?:median )?)([\\d.]+)(ns|µs|us|ms|s)?`));
    const value = m ? Number(m[1]) * (UNIT[m[2]] ?? 1) : NaN;
    if (!(value > 0)) throw new Error(`${arm}: no value for ${name}`);
    return value;
  });
}
function quantile(values, q) {
  const s = [...values].sort((a, b) => a - b);
  const at = (s.length - 1) * q;
  const lo = Math.floor(at);
  return s[lo] + (s[Math.ceil(at)] - s[lo]) * (at - lo);
}

// The 95% range of the median, from the order of the values alone: no shape is assumed.
function range95(values) {
  const s = [...values].sort((a, b) => a - b);
  let p = 0.5 ** s.length; // the chance of exactly k values below the median, k = 0
  let below = 0;
  let k = 0;
  while (below + p <= 0.025) {
    below += p;
    p *= (s.length - k) / (k + 1);
    k += 1;
  }
  if (!k) return [-Infinity, Infinity]; // too few pairs for a 95% range
  return [s[k - 1], s[s.length - k]];
}

run('base'); // fills the file cache, not counted
run('head');
const rows = [];
for (let i = 0; i < pairs; i++) {
  const row = {};
  for (const arm of i % 2 ? ['again', 'head', 'base'] : ['base', 'head', 'again']) row[arm] = run(arm);
  rows.push(row);
}
if (opt('--out')) writeFileSync(opt('--out'), JSON.stringify({ pairs, commands, names, rows }));

let bad = false;
const pct = (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
for (const [n, name] of names.entries()) {
  const diff = (arm) => rows.map((r) => (r[arm][n] / r.base[n] - 1) * 100);
  const head = quantile(diff('head'), 0.5);
  const headRange = range95(diff('head')).map(pct).join(' to ');
  const self = quantile(diff('again'), 0.5);
  const [low, high] = range95(diff('again'));
  const result = high - low > 3 ? 'CANNOT ANSWER' : head > 3 ? 'FAIL' : 'PASS';
  bad ||= result !== 'PASS';
  const mid = (arm) => quantile(rows.map((r) => r[arm][n]), 0.5).toFixed(3);
  console.log(
    `${result}  ${name}: base ${mid('base')}, head ${mid('head')}, head/base ${pct(head)} ` +
      `(95% range ${headRange}), base/base ${pct(self)} ` +
      `(95% range ${pct(low)} to ${pct(high)}), ${pairs} pairs`,
  );
}
process.exitCode = bad ? 1 : 0;
