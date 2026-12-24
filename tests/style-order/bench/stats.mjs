// Shared by native.mjs, web.mjs and size.mjs: the pairs, the record of a run, and its table.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { judge, LIMIT } from './judge.mjs';

/** Fixed here, before any run. No pair is dropped, and a finished run gets no more pairs (`begin`). */
export const PAIRS = 24;

export const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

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

const percent = ([low, high]) => `${low.toFixed(2)} % to ${high.toFixed(2)} %`;
/** The table of one run and its result. `judged` is false for rows that are for information. */
export function report(title, { unit, write, absolute = [], judged = true }, data) {
  const middle = (side, row) => median(data.map((pair) => pair[side][row])).toFixed(3);
  if (data.length !== PAIRS) {
    console.log(`\n**${title}**: a trial of ${data.length} pairs. It does not count and is not judged.\n`);
    for (const row in data[0].old) console.log(`- ${row}: ${middle('old', row)} → ${middle('new', row)} ${unit}`);
    return null;
  }
  const run = judge(data, absolute);
  console.log(`\n**${title}** (${data.length} pairs)\n`);
  console.log(
    `| Row | ${unit}, old to new | control, 95 % range | change, 95 % range | new - old in ${write}, 95 % range | Verdict |`,
  );
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const { row, control, controlHolds, change, difference, verdict } of run.rows)
    console.log(
      `| ${row} | ${middle('old', row)} → ${middle('new', row)} | ${percent(control)}${controlHolds ? '' : ' (bad)'} | ${percent(change)} | ${difference.map((x) => x.toFixed(3)).join(' to ')} | ${judged ? verdict : 'for information'} |`,
    );
  if (!judged) return null;
  console.log(`\n**Result: ${run.result}.**${run.bad.length ? ` Bad control: ${run.bad.join('; ')}.` : ''}`);
  for (const { row, difference, verdict } of run.rows)
    if (verdict === 'fail')
      console.log(
        `- ${row}: ${absolute.includes(row) ? 'over its limit' : `over +${LIMIT} %`}, ${difference.map((x) => x.toFixed(3)).join(' to ')} ${write} more.`,
      );
  return run.result;
}

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
/** Writes the record of a run before it starts: the commits, the machine, the pairs. Refuses a file that is there. */
export function begin(file, old, next, count) {
  const about = { started: new Date().toISOString(), pairs: count };
  for (const [side, repo] of [
    ['old', old],
    ['new', next],
  ]) {
    const changed = git(repo, 'status', '--porcelain', '--untracked-files=no');
    if (changed) throw new Error(`${side} has changed files:\n${changed}`);
    about[side] = git(repo, 'rev-parse', 'HEAD');
  }
  Object.assign(about, { cpu: os.cpus()[0].model, node: process.version, load: os.loadavg() });
  // `wx`: a finished run is not run again under its name, and gets no more pairs.
  fs.writeFileSync(file, JSON.stringify({ about }, null, 1), { flag: 'wx' });
  console.log(JSON.stringify(about));
  return about;
}
/** Every single pair goes into the file. */
export const save = (file, about, data) => fs.writeFileSync(file, JSON.stringify({ about, data }, null, 1));
/** 0: every run passed. 1: one failed. 2: one cannot answer or has no result. */
export function finish(results) {
  process.exitCode = results.includes('fail')
    ? 1
    : results.some((result) => result !== 'pass' && result !== null)
      ? 2
      : 0;
}
