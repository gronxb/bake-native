// node run.mjs <checkout of the old side> <checkout of the new side> <results> <pairs> <first|compare> : the web bench of #763, judged by the
// rule of #738, for React and Octane.
// `first` times the old side against itself, with the old checkout also as the new one. It gives the number of pairs, before the new side runs.
// `compare` takes only a number of pairs that a `first` run has used: 12, 24, 36 or 48. Both checkouts need `pnpm install --frozen-lockfile`. Nothing is written into them.
// The files are those of #763 at BENCH, unchanged but for the number of pairs. That bench has rules of its own; this gate keeps its own (judge.mjs).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { judge, report } from './judge.mjs';

const BENCH = '60de148a11a59e67bf88d54aab2d43db7f010937';
const OLD = '33c8c67f619e2f6622f414f03ecf914df3554b46';
const RENDERERS = ['react', 'octane'];
const ROWS = 8;
/** The files of the bench stop with an error at any other number. When a `first` run asks for a number between them, take the next one. */
const COUNTS = [12, 24, 36, 48];
const PLANNED = 'export const PAIRS = 24;\n';

/** `stats.mjs` of the bench with this number of pairs. */
export function withPairs(source, count) {
  if (source.split(PLANNED).length !== 2) throw new Error('stats.mjs has no single place for the number of pairs');
  return source.replace(PLANNED, `export const PAIRS = ${count};\n`);
}

/** The pairs of one renderer from the file of a run, with the names of judge.mjs. A run without all of them does not count. */
export function pairsOf(run, renderer, count) {
  const pairs = run.data?.[renderer] ?? [];
  if (pairs.length !== count)
    throw new Error(`${renderer}: ${pairs.length} pairs, planned ${count}: the run does not count`);
  const names = Object.keys(pairs[0].old);
  if (names.length !== ROWS) throw new Error(`${renderer}: ${names.length} rows, planned ${ROWS}`);
  return { names, pairs: pairs.map(({ old, control, new: fresh }) => ({ old, old2: control, new: fresh })) };
}

function main([oldSide, newSide, results, number, mode]) {
  const count = Number(number);
  if (!['first', 'compare'].includes(mode) || !COUNTS.includes(count))
    throw new Error('run.mjs <old checkout> <new checkout> <results> <12|24|36|48 pairs> <first|compare>');
  const [old, next] = [oldSide, newSide].map((path) => resolve(path));
  const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  for (const repo of [old, next]) if (git(repo, 'status', '--porcelain')) throw new Error(`${repo} is not clean`);
  if (git(old, 'rev-parse', 'HEAD') !== OLD) throw new Error(`the old side is not at ${OLD}`);
  const saved = (kind) => join(resolve(results), `web-${kind}-${count}.json`);
  if (mode === 'compare' && !existsSync(saved('first'))) throw new Error(`no first run with ${count} pairs`);
  if (existsSync(saved(mode))) throw new Error(`${saved(mode)} exists`); // a run is never written over
  mkdirSync(resolve(results), { recursive: true });

  const folder = mkdtempSync(join(tmpdir(), 'web-style-'));
  try {
    for (const file of ['web.mjs', 'stats.mjs', 'judge.mjs']) {
      const source = git(next, 'show', `${BENCH}:tests/style-order/bench/${file}`) + '\n';
      writeFileSync(join(folder, file), file === 'stats.mjs' ? withPairs(source, count) : source);
    }
    // Its own table and exit status follow its own rules, so they are not shown and not used. Its errors are.
    const { stderr } = spawnSync(
      process.execPath,
      [join(folder, 'web.mjs'), old, mode === 'first' ? old : next, saved(mode)],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        encoding: 'utf8',
      },
    );
    process.stderr.write(stderr);
  } finally {
    rmSync(folder, { recursive: true });
  }
  if (!existsSync(saved(mode))) throw new Error('the bench wrote no file: the run does not count');
  const run = JSON.parse(readFileSync(saved(mode), 'utf8'));
  const sides = RENDERERS.map((renderer) => ({ renderer, ...pairsOf(run, renderer, count) }));
  const answers = sides.flatMap(({ renderer, names, pairs }) => {
    const judged = judge(pairs, names, count);
    console.log(
      `== ${renderer} ${mode}: ${count} pairs, old ${run.about.old}, new ${run.about.new}, Chromium ${run.about.chromium}`,
    );
    console.log(report(judged, count, mode === 'first').join('\n'));
    return Object.values(judged).map((row) => row.answer);
  });
  if (mode === 'compare')
    process.exitCode = answers.includes('ABOVE 3 %') ? 1 : answers.every((answer) => answer === 'ok') ? 0 : 2;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
