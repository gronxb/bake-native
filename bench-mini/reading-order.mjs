// node bench-mini/reading-order.mjs <folder of build-reading-order.sh> [--try]
// The one measurement of the remembered mark in #1028, on the Mac mini. No build. Rules fixed before the run:
//   three programs and the control, 600 pairs, the order turns. macOS cannot pin a process to a core and gives a
//   higher priority only to root: each program runs unpinned at normal priority.
//   The control is good when its 95 % range is at most 3 points wide and lies within -3 % and +3 %, in all rows.
//   PASS when the upper end of the 95 % range of the repair ("mark") is at most +3 % in all rows and the
//   control is good. A control that is not good means CANNOT ANSWER, whatever the repair shows. No pair is dropped.
//   One call runs one part: whole groups of four rounds, so each program has each place in the order once. No group
//   starts after 13 minutes. A part prints how many pairs there are and no range; the call that reaches 600 answers
//   from all parts together. Saved after each group: a part that breaks off loses only the group it was in.
//   A program ran "slow" in a round when its Tab time without attributes is over 1.35 times its smallest one.
// `--try` runs one round to check the setup and judges nothing. Exit code 5: this part is done, more to go.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beside, machine, startMarks, withLoad } from './lib.mjs';
const dir = process.argv[2];
if (!dir || dir.startsWith('--')) throw new Error('usage: node reading-order.mjs <folder> [--try]');
const once = process.argv.includes('--try');
const ROUNDS = 600;
const PART_MS = 13 * 60_000;
const sides = [
  ['before', 'before'],
  ['control', 'before'],
  ['after', 'after'],
  ['mark', 'mark'],
];
const run = (exe) => JSON.parse(execFileSync(join(dir, exe), { encoding: 'utf8' }));
const middle = (l) => {
  const s = l.toSorted((a, b) => a - b),
    m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** One round: every program once, the order turned by its number. */
async function pair(i) {
  const order = [...sides];
  for (let t = 0; t < i % sides.length; t++) order.push(order.shift());
  const round = {},
    shares = {};
  for (const [name, exe] of order) {
    const { value, share } = await withLoad(() => run(exe));
    round[name] = value;
    shares[name] = share;
  }
  return [round, shares];
}
console.log(`machine: ${machine()}`);
if (once) {
  console.log(...(await pair(0)));
  process.exit();
}
// All parts are of the same programs on the same machine.
const hash = (exe) =>
  createHash('sha256')
    .update(readFileSync(join(dir, exe)))
    .digest('hex');
const of = [machine(), ...['before', 'after', 'mark'].map(hash)].join(' ');
const file = join(dir, 'mark-parts.json');
const saved = existsSync(file)
  ? JSON.parse(readFileSync(file, 'utf8'))
  : { of, parts: [], rounds: [], named: [], marks: {} };
if (saved.of !== of) throw new Error('the earlier parts are of other programs or another machine');
const { parts, rounds, named, marks } = saved;
if (rounds.length >= ROUNDS) throw new Error('all pairs are there; their result counts');
const from = rounds.length;
const start = performance.now();
parts.push(from);
startMarks();
while (rounds.length < ROUNDS && performance.now() - start < PART_MS) {
  for (const _ of sides) {
    const [round, shares] = await pair(rounds.length);
    rounds.push(round);
    named.push(shares);
    const mark = beside(rounds.length);
    if (mark) marks[rounds.length] = mark;
  }
  writeFileSync(`${file}.new`, JSON.stringify(saved));
  renameSync(`${file}.new`, file);
}
const minutes = ((performance.now() - start) / 60_000).toFixed(1);
console.log(`part ${parts.length}: pairs ${from + 1} to ${rounds.length} of ${ROUNDS} in ${minutes} minutes`);
if (rounds.length < ROUNDS) process.exit(5);
const rows = Object.keys(rounds[0].before);
writeFileSync(join(dir, 'mark-rounds.json'), JSON.stringify(saved));
const mark = rows.find((r) => r.startsWith('tab, 0'));
const least = Object.fromEntries(sides.map(([n]) => [n, Math.min(...rounds.map((r) => r[n][mark]))]));
console.log('speed of each round (before control after mark; f fast, S slow):');
console.log(
  rounds.map((r, i) => `${i + 1}:${sides.map(([n]) => (r[n][mark] > 1.35 * least[n] ? 'S' : 'f')).join('')}`).join(' '),
);
console.log('the named exceptions during each run, in % of one core:');
for (const [i, r] of named.entries()) for (const [n] of sides) console.log(`  ${i + 1} ${n}: ${r[n]}`);
console.log(`marked pairs: ${Object.keys(marks).length} of ${ROUNDS}`);
for (const text of Object.values(marks)) console.log(`  ${text}`);
let seed = 7;
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const pc = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(1)} %`;
let valid = true,
  pass = true;
for (const row of rows) {
  console.log(`${row} (Mac mini): before ${middle(rounds.map((r) => r.before[row])).toFixed(1)} us`);
  for (const [name] of sides.slice(1)) {
    const d = rounds.map((r) => (r[name][row] / r.before[row] - 1) * 100);
    const boot = Array.from({ length: 4000 }, () => middle(d.map(() => d[random(ROUNDS)]))).sort((a, b) => a - b);
    const [m, lo, hi] = [middle(d), boot[100], boot[3899]];
    console.log(
      `  ${name}: ${middle(rounds.map((r) => r[name][row])).toFixed(1)} us, ${pc(m)}, 95 % range ${pc(lo)} to ${pc(hi)}`,
    );
    if (name === 'control' && (hi - lo > 3 || lo < -3 || hi > 3)) valid = false;
    if (name === 'mark' && hi > 3) pass = false;
  }
}
console.log(
  valid
    ? pass
      ? 'PASS, control good'
      : 'NOT PASSED: an upper end is above +3 %, control good'
    : `CANNOT ANSWER: the control misses its limits (upper ends of the repair ${pass ? 'all at or below' : 'not all at or below'} +3 %)`,
);
