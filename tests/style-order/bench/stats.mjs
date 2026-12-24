// Shared by native.mjs and web.mjs. The number of pairs is fixed here, before any run. No pair is dropped.
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

export const PAIRS = 24;
// Student's t for 95 % and 23 degrees of freedom. It belongs to PAIRS = 24.
const T = 2.069;

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
export const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};
/** The 95 % range of the mean of `v`. */
function range(v) {
  const m = mean(v);
  const sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1));
  const half = (T * sd) / Math.sqrt(v.length);
  return [m - half, m + half];
}

/** Runs `one(side)` for old, old again (control) and new. The order turns round with every pair. */
export async function pairs(count, one) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const row = {};
    for (const side of i % 2 ? ['new', 'old', 'control'] : ['control', 'old', 'new'])
      row[side] = await one(side === 'new' ? 'new' : 'old');
    rows.push(row);
    console.error(`pair ${i + 1} of ${count}`);
  }
  return rows;
}

/** One line per case: ratios of the pairs, and the difference new - old with its 95 % range. */
export function report(title, unit, rows) {
  console.log(`\n**${title}** (${rows.length} pairs${rows.length === PAIRS ? '' : ', A TRIAL: DOES NOT COUNT'})\n`);
  console.log(
    `| Row | control median | new/old median | 95 % range of the ratio | ${unit}, old to new | new - old, 95 % range |`,
  );
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const k of Object.keys(rows[0].old)) {
    const ratio = (side) => rows.map((r) => r[side][k] / r.old[k]);
    const [low, high] = range(ratio('new').map(Math.log)).map(Math.exp);
    const [from, to] = range(rows.map((r) => r.new[k] - r.old[k]));
    const of = (side) => median(rows.map((r) => r[side][k])).toFixed(3);
    console.log(
      `| ${k} | ${median(ratio('control')).toFixed(3)} | ${median(ratio('new')).toFixed(3)} | ${low.toFixed(3)}–${high.toFixed(3)} | ${of('old')} → ${of('new')} | ${from.toFixed(3)} to ${to.toFixed(3)} |`,
    );
  }
}

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
/** The two commits and the machine. A checkout with changed files does not count. */
export function identify(old, next) {
  const commits = {};
  for (const [side, repo] of [
    ['old', old],
    ['new', next],
  ]) {
    const changed = git(repo, 'status', '--porcelain', '--untracked-files=no');
    if (changed) throw new Error(`${side} has changed files:\n${changed}`);
    commits[side] = git(repo, 'rev-parse', 'HEAD');
  }
  const about = { ...commits, cpu: os.cpus()[0].model, node: process.version, load: os.loadavg() };
  console.log(JSON.stringify(about));
  return about;
}
/** Every single pair goes into the file. */
export const save = (file, about, data) => fs.writeFileSync(file, JSON.stringify({ about, data }, null, 1));
