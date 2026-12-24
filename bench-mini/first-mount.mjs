// #1060: first mount of a large tree (600 cards of 8 nodes at 2.625x), old against new.
//   node first-mount.mjs <out> [--try]
// The plan is fixed: 30 pairs old/new and 30 control pairs old/old, in turns; the side that starts changes with
// every pair. No pair is left out and none is added. Each program prints "<first mount ms> <style change ms>".
// Only the first number counts: device-lengths.mjs has a longer program for the second one.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { machine, withLoad } from './lib.mjs';

const PAIRS = 30;
const T = 2.045; // Student's t, 29 degrees of freedom, 95 %
const LIMIT = 3; // %, for the whole range
const WHAT = ['first mount'];

/** The mean of `y / x` in % with its 95 % range, from the logarithms of the pairs. */
export function range(pairs, k) {
  const r = pairs.map(([x, y]) => Math.log(y[k] / x[k]));
  const mean = r.reduce((a, b) => a + b) / r.length;
  const half = T * Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1) / r.length);
  return [mean, mean - half, mean + half].map((v) => (Math.exp(v) - 1) * 100);
}

/** One answer for one of the two times. The control decides first whether this run can answer at all. */
export function answer([, low, high], [, controlLow, controlHigh]) {
  if (![low, high, controlLow, controlHigh].every(Number.isFinite)) return 'CANNOT ANSWER';
  if (controlLow < -LIMIT || controlHigh > LIMIT || controlHigh - controlLow > LIMIT) return 'CANNOT ANSWER';
  return high <= LIMIT ? 'PASSED' : 'NOT PASSED';
}

async function main(out, trial) {
  const name = machine();
  const run = async (side) => {
    const { value, share } = await withLoad(() => execFileSync(join(out, side), { encoding: 'utf8' }));
    const times = value.trim().split(' ').map(Number);
    if (times.length !== 2 || !times.every((v) => v > 0)) throw new Error(`${side} printed "${value.trim()}"`);
    return { times, share };
  };
  await run('old');
  await run('new');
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
      sets[set].push([x.times, y.times]);
      raw.push({ set, pair: i, first: i % 2 ? second : 'old', old: x, second: y });
      console.log(`${name} | ${set} ${i} | ${x.times.join(' ')} (${x.share}) | ${y.times.join(' ')} (${y.share})`);
    }
  if (trial) return;
  writeFileSync(join(out, 'first-mount-pairs.json'), JSON.stringify({ machine: name, raw }, null, 1));
  const answers = WHAT.map((what, k) => {
    for (const [set, pairs] of Object.entries(sets)) {
      const [mean, low, high] = range(pairs, k).map((v) => v.toFixed(2));
      const sorted = pairs.map(([x]) => x[k]).sort((a, b) => a - b);
      const median = ((sorted[PAIRS / 2 - 1] + sorted[PAIRS / 2]) / 2).toFixed(3);
      console.log(`${name} | ${set} ${what}: ${mean} %, 95 % range ${low} % to ${high} %, old median ${median} ms`);
    }
    return `${what} ${answer(range(sets['new/old'], k), range(sets['old/old'], k))}`;
  });
  console.log(`#1060 on ${name}: ${answers.join('; ')} (limit +${LIMIT} % for the whole range)`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
  await main(resolve(process.argv[2]), process.argv.includes('--try'));
