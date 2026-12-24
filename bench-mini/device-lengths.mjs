// #1060, the repeat of its second row: one style change in a large tree (600 cards of 8 nodes at 2.625x), old against new.
//   node device-lengths.mjs <out> [--try]
// The plan is fixed (RULES.txt): 30 pairs old/new and 30 control pairs old/old, in turns; the side that starts changes
// with every pair. No pair is left out and none is added. Each program prints one JSON line; its `ms` is the median of
// its counted changes and the only number that decides. Instructions and counters explain.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { machine, withLoad } from './lib.mjs';

const PAIRS = 30;
const T = 2.045; // Student's t, 29 degrees of freedom, 95 %
const LIMIT = 3; // %, for the whole range
const WARM_UP = 100;
const CHANGES = 400;

/** The mean of `y / x` in % with its 95 % range, from the logarithms of the pairs. */
export function range(pairs) {
  const r = pairs.map(([x, y]) => Math.log(y / x));
  const mean = r.reduce((a, b) => a + b) / r.length;
  const half = T * Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1) / r.length);
  return [mean, mean - half, mean + half].map((v) => (Math.exp(v) - 1) * 100);
}

/** The answer. The control decides first whether this run can answer at all. */
export function answer([, low, high], [, controlLow, controlHigh]) {
  if (![low, high, controlLow, controlHigh].every(Number.isFinite)) return 'CANNOT ANSWER';
  if (controlLow < -LIMIT || controlHigh > LIMIT || controlHigh - controlLow > LIMIT) return 'CANNOT ANSWER';
  return high <= LIMIT ? 'PASSED' : 'NOT PASSED';
}

/** What one program printed. */
export function read(text, side) {
  const run = JSON.parse(text);
  if (!(run.ms > 0) || run.warmUp !== WARM_UP || run.changes !== CHANGES || !run.work)
    throw new Error(`${side} printed "${text.trim()}"`);
  return run;
}

/** One line for each counter, and the names of those of which the new side has more. */
export function compareWork(old, now) {
  const lines = Object.keys(old).map((name) => {
    const show = (w) => `${w[name].mean} (first change ${w[name].first}, ${w[name].low} to ${w[name].high})`;
    return `per change, ${name}: old ${show(old)}, new ${show(now)}`;
  });
  return { lines, more: Object.keys(old).filter((name) => now[name].mean > old[name].mean) };
}

async function main(out, trial) {
  const name = machine();
  const work = {};
  const run = async (side) => {
    const { value, share } = await withLoad(() => execFileSync(join(out, side), { encoding: 'utf8' }));
    const one = read(value, side);
    // The counters do not depend on the machine: each run of one side has the same.
    const text = JSON.stringify(one.work);
    if ((work[side] ??= text) !== text) console.log(`COUNTERS DIFFER between two runs of ${side}: ${text}`);
    return { ms: one.ms, instructions: one.instructions, share };
  };
  await run('old');
  await run('new');
  const { lines, more } = compareWork(JSON.parse(work.old), JSON.parse(work.new));
  for (const line of lines) console.log(line);
  console.log(`the new side has more of: ${more.join(', ') || 'none'}`);
  const sets = { 'new/old': [], 'old/old': [] };
  const raw = [];
  for (let i = 0; i < (trial ? 1 : PAIRS); i++)
    for (const [set, second] of [['new/old', 'new'], ['old/old', 'old']]) {
      let x;
      let y;
      if (i % 2) {
        y = await run(second);
        x = await run('old');
      } else {
        x = await run('old');
        y = await run(second);
      }
      sets[set].push([x, y]);
      raw.push({ set, pair: i, first: i % 2 ? second : 'old', old: x, second: y });
      const show = (r) => `${r.ms.toFixed(4)} ms, ${r.instructions ?? 'no'} instructions (${r.share})`;
      console.log(`${name} | ${set} ${i} | ${show(x)} | ${show(y)}`);
    }
  if (trial) return;
  writeFileSync(join(out, 'style-change-pairs.json'), JSON.stringify({ machine: name, work, raw }, null, 1));
  const ranges = {};
  for (const [set, pairs] of Object.entries(sets)) {
    ranges[set] = range(pairs.map((p) => p.map((r) => r.ms)));
    const [mean, low, high] = ranges[set].map((v) => v.toFixed(2));
    const sorted = pairs.map(([x]) => x.ms).sort((a, b) => a - b);
    const median = ((sorted[PAIRS / 2 - 1] + sorted[PAIRS / 2]) / 2).toFixed(4);
    console.log(`${name} | ${set} one style change: ${mean} %, 95 % range ${low} % to ${high} %, old median ${median} ms`);
    if (pairs.flat().every((r) => r.instructions > 0)) {
      const counts = range(pairs.map((p) => p.map((r) => r.instructions))).map((v) => v.toFixed(2));
      console.log(`${name} | ${set} instructions per change (explain, do not decide): ${counts[0]} %, ${counts[1]} % to ${counts[2]} %`);
    }
  }
  console.log(`the new side has more of: ${more.join(', ') || 'none'}`);
  console.log(`#1060 on ${name}: one style change ${answer(ranges['new/old'], ranges['old/old'])} (limit +${LIMIT} % for the whole range)`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
  await main(resolve(process.argv[2]), process.argv.includes('--try'));
