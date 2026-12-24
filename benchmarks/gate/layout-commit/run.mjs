// node run.mjs control <old out> <old out> <results> <pairs>, then node run.mjs compare <old out> <new out> <results> <pairs>
// An <out> is a folder of build.sh. `control` is the old side against itself and gives the number of pairs. `compare` takes only a control of the
// same old program with the same number. A run that fails ends the script and is kept in the file; nothing is written over.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { exitOf } from '../web-style/judge.mjs';
import { answerOf, compare, parse, report } from './judge.mjs';

const [mode, oldOut, newOut, folder, number] = process.argv.slice(2);
const count = Number(number);
if (!['control', 'compare'].includes(mode) || !Number.isInteger(count) || count < 12 || count % 2)
  throw new Error('run.mjs <control|compare> <old out> <new out> <results> <even number of pairs, 12 or more>');
const programs = { old: resolve(oldOut, 'layout_commit'), new: resolve(newOut, 'layout_commit') };
const about = Object.fromEntries(
  Object.entries(programs).map(([side, program]) => [
    side,
    {
      commit: readFileSync(`${program}.commit`, 'utf8').trim(),
      sha256: createHash('sha256').update(readFileSync(program)).digest('hex'),
    },
  ]),
);
if (mode === 'control' && about.old.sha256 !== about.new.sha256)
  throw new Error('a control compares one build with itself');

const saved = (kind, end) => join(resolve(folder), `layout-commit-${kind}.${end}`);
const control = mode === 'compare' ? JSON.parse(readFileSync(saved('control', 'json'), 'utf8')) : undefined;
if (control && (control.count !== count || control.about.old.sha256 !== about.old.sha256))
  throw new Error(`the control had ${control.count} pairs of the build ${control.about.old.sha256}`);

mkdirSync(resolve(folder), { recursive: true });
writeFileSync(saved(mode, 'jsonl'), '', { flag: 'wx' });
const pairs = [];
for (let i = 0; i < count; i++) {
  const pair = {};
  for (const side of i % 2 ? ['new', 'old'] : ['old', 'new']) {
    const args = ['layout_commit', '--exact', '--ignored', '--nocapture', '--test-threads=1'];
    const { status, signal, stdout, stderr } = spawnSync(programs[side], args, { encoding: 'utf8' });
    const output = `${stdout}${stderr}`;
    appendFileSync(
      saved(mode, 'jsonl'),
      `${JSON.stringify({ pair: i, side, status, signal, load: loadavg()[0], output })}\n`,
    );
    if (status !== 0) throw new Error(`pair ${i}, ${side}: exit ${status ?? signal}\n${output.slice(-2000)}`);
    pair[side] = parse(output);
  }
  pairs.push(pair);
}

const rows = compare(pairs);
writeFileSync(saved(mode, 'json'), `${JSON.stringify({ count, about, rows }, null, 1)}\n`, { flag: 'wx' });
console.log(`== layout-commit ${mode}: ${count} pairs, old ${about.old.commit}, new ${about.new.commit}`);
console.log(report(rows, count, control?.rows).join('\n'));
if (control) process.exitCode = exitOf(Object.entries(rows).map(([row, n]) => answerOf(row, n, control.rows[row])));
