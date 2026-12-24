// node run.mjs <checkout of the new side> <results> <react|octane> <pairs> <first|compare> : the style bench of #763, judged by the rule of #738.
// `first` times the old side against itself, with the old bundle also as the new one. It gives the number of pairs, before the new side runs.
// `compare` takes only a number of pairs that a `first` run has used. The checkout needs node_modules and built packages.
// The programs are those of #763 at BENCH, unchanged but for one line that saves the pairs.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { judge, report } from './judge.mjs';

const BENCH = 'd5af1d2f2d95b7c0e19c2c9eb8cb2c28f33424f6';
const OLD = '33c8c67f619e2f6622f414f03ecf914df3554b46';
const [checkout, results, renderer, number, mode] = process.argv.slice(2);
const count = Number(number);
if (!['react', 'octane'].includes(renderer) || !['first', 'compare'].includes(mode) || !(count >= 12) || count % 2)
  throw new Error('run.mjs <checkout> <results> <react|octane> <even number of pairs from 12> <first|compare>');
const repo = resolve(checkout);
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
if (git('status', '--porcelain')) throw new Error(`${repo} is not clean`);
const saved = (kind) => join(resolve(results), `web-${renderer}-${kind}-${count}.json`);
if (mode === 'compare' && !existsSync(saved('first'))) throw new Error(`no first run with ${count} pairs`);
if (existsSync(saved(mode))) throw new Error(`${saved(mode)} exists`); // a run is never written over
mkdirSync(resolve(results), { recursive: true });

const bench = join(repo, 'tests/style-order/bench');
const had = existsSync(bench);
const node = (file, args, env = {}) => {
  const { status } = spawnSync(process.execPath, [join(bench, file), ...args], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (status !== 0) throw new Error(`${file} ended with ${status}: the run does not count`);
};
try {
  mkdirSync(bench, { recursive: true });
  const program = (file) => git('show', `${BENCH}:tests/style-order/bench/${file}`);
  const [before, after] = [
    'T.push(r); }\n',
    "T.push(r); }\n  fs.writeFileSync(process.env.PAIRS_FILE, JSON.stringify({ rows: Object.keys(ROWS), pairs: T }), { flag: 'wx' });\n",
  ];
  const timed = program('run.mjs');
  if (timed.split(before).length !== 2) throw new Error('run.mjs has no single place that ends the pairs');
  writeFileSync(join(bench, 'gate-build.mjs'), program('build.mjs'));
  writeFileSync(join(bench, 'gate-run.mjs'), timed.replace(before, after));
  node('gate-build.mjs', [OLD]);
  if (mode === 'first') copyFileSync(join(bench, `old-${renderer}.js`), join(bench, `new-${renderer}.js`));
  node('gate-run.mjs', [renderer, String(count)], { PAIRS_FILE: saved(mode) });
} finally {
  for (const file of [
    'gate-build.mjs',
    'gate-run.mjs',
    'old-react.js',
    'new-react.js',
    'old-octane.js',
    'new-octane.js',
  ])
    rmSync(join(bench, file), { force: true });
  if (!had) rmSync(bench, { recursive: true });
}
const { rows, pairs } = JSON.parse(readFileSync(saved(mode), 'utf8'));
const judged = judge(pairs, rows, count);
console.log(
  `== ${renderer} ${mode}: ${count} pairs, new side ${mode === 'first' ? OLD : git('rev-parse', 'HEAD').trim()}`,
);
console.log(report(judged, count, mode === 'first').join('\n'));
const answers = Object.values(judged).map((row) => row.answer);
if (mode === 'compare')
  process.exitCode = answers.includes('ABOVE 3 %') ? 1 : answers.every((answer) => answer === 'ok') ? 0 : 2;
