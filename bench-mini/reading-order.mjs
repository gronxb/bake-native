// node bench-mini/reading-order.mjs <folder of build-reading-order.sh> (<lanes> | --try | --decided)
// The one measurement of the remembered mark in #1028, on the Mac mini. No build. Rules fixed before the run:
//   three programs and the control, 600 pairs, the order turns. macOS cannot pin a process to a core and gives a
//   higher priority only to root: each program runs unpinned at normal priority.
//   The control is good when its 95 % range is at most 3 points wide and lies within -3 % and +3 %, in all rows.
//   PASS when the upper end of the 95 % range of the repair ("mark") is at most +3 % in all rows and the
//   control is good. A control that is not good means CANNOT ANSWER, whatever the repair shows. No pair is dropped.
//   One call runs one part: whole groups of four rounds, so each program has each place in the order once. A part
//   ends at 300 pairs and the next one at 600, however fast the machine is. No group starts later than
//   20 minutes after the start of its part: then the part ends like one that broke off (exit code 5), so that the merge queue goes on.
//   A run over 60 seconds is killed and ends the part the same way; its group is lost and not judged.
//   That decides nothing about the numbers. A part that needed more than 13 minutes is named beside the answer, and so is a lost group. A part prints how many pairs there are and no range; the call that reaches 600 answers
//   from all parts together. Saved after each group: a part that breaks off loses only the group it was in, and the next call goes on to the same end.
//   After each pair the script looks what was beside it (marks.mjs). The answer has to be the same without the marked pairs.
//   A program ran "slow" in a round when its Tab time without attributes is over 1.35 times its smallest one.
// `--try` runs one round to check the setup and judges nothing. Exit code 5: this part is done, more to go.
// 7: a build, a test, an install or a device ran beside a pair. No number is shown and no further part starts until Audit has decided. When it was
// ours, the measurement is void. When no lane of ours ran it, `--decided` marks its pairs. It runs no program; then the parts go on.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { closedBy } from './beside.mjs';
import { machine, withLoad } from './lib.mjs';
import { goesOn, joined, notOurs, partEnd, runProgram, verdict, watch, wholeGroup } from './marks.mjs';
import { startsLine } from './standing.mjs';
const dir = process.argv[2];
if (!dir || dir.startsWith('--'))
  throw new Error('usage: node reading-order.mjs <folder> (<lanes> | --try | --decided)');
const once = process.argv.includes('--try');
const lanes = process.argv[3];
if (!lanes) throw new Error('the list of the lanes is missing');
const ROUNDS = 600;
const PART = 300;
const sides = [
  ['before', 'before'],
  ['control', 'before'],
  ['after', 'after'],
  ['mark', 'mark'],
];
const run = (exe) => runProgram(join(dir, exe));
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
  : { of, parts: [], rounds: [], named: [], seen: [], slow: [] };
if (saved.of !== of) throw new Error('the earlier parts are of other programs or another machine');
const { parts, rounds, named } = saved;
const keep = () => {
  writeFileSync(`${file}.new`, JSON.stringify(saved));
  renameSync(`${file}.new`, file);
};
const stopForAudit = () => {
  if (!joined(parts, saved.seen).load) return;
  console.log('STOPPED: a build, a test, an install or a device ran beside it. To Audit; nobody opens the numbers');
  process.exit(7);
};
const decided = lanes === '--decided';
if (decided) {
  if (!joined(parts, saved.seen).load) throw new Error('there is nothing to decide');
  saved.seen = notOurs(saved.seen);
  keep();
} else {
  stopForAudit();
  if (rounds.length >= ROUNDS) throw new Error('all pairs are there; their result counts');
  parts.push(rounds.length);
}
const { seen } = saved;
const from = rounds.length;
const end = Math.min(partEnd(from, PART), ROUNDS);
const start = performance.now();
const look = decided ? undefined : watch(lanes);
let hung = false;
while (look && !hung && goesOn(rounds.length, end, performance.now() - start)) {
  const whole = await wholeGroup([rounds, named, seen], sides.length, async () => {
    const [round, shares] = await pair(rounds.length);
    rounds.push(round);
    named.push(shares);
    seen.push(look(rounds.length));
  });
  if (!whole) {
    hung = true;
    saved.slow.push(
      `part ${parts.length}: a run took more than 60 seconds, its group after pair ${rounds.length} is lost`,
    );
    console.log(saved.slow.at(-1));
  }
  keep();
}
const minutes = ((performance.now() - start) / 60_000).toFixed(1);
if (look) console.log(`part ${parts.length}: pairs ${from + 1} to ${rounds.length} of ${ROUNDS} in ${minutes} minutes`);
if (look && rounds.length < end)
  console.log(`${hung ? 'a run hung' : '20 minutes are over'}: the next part goes on to ${end}`);
if (look && minutes > 13) {
  saved.slow.push(`part ${parts.length} needed ${minutes} minutes, more than 13`);
  keep();
}
stopForAudit();
const marks = joined(parts, seen);
// Too many marks cannot get fewer: then no further part helps.
const over = closedBy(marks, ROUNDS);
if (rounds.length < ROUNDS && !over) process.exit(5);
writeFileSync(join(dir, 'mark-rounds.json'), JSON.stringify(saved));
console.log(
  `marked pairs: ${marks.pairs.length} of ${rounds.length}${marks.pairs.length ? `: ${marks.pairs.join(' ')}` : ''}`,
);
for (const [i, { mark, found }] of seen.entries()) {
  if (mark) console.log(`  ${mark}`);
  for (const one of found) if (!one.listed || one.load) console.log(`  pair ${i + 1}: ${JSON.stringify(one)}`);
}
console.log(
  startsLine(
    seen.map(({ found }, i) => [sides[(i + sides.length - 1) % sides.length][0], found]),
    sides.map(([name]) => name),
  ),
);
if (over) {
  console.log(over);
  process.exit();
}
const { closed, lines } = verdict(rounds, marks);
if (!closed) {
  const row = Object.keys(rounds[0].before).find((r) => r.startsWith('tab, 0'));
  const least = Object.fromEntries(sides.map(([n]) => [n, Math.min(...rounds.map((r) => r[n][row]))]));
  const speed = (r) => sides.map(([n]) => (r[n][row] > 1.35 * least[n] ? 'S' : 'f')).join('');
  console.log('speed of each round (before control after mark; f fast, S slow):');
  console.log(rounds.map((r, i) => `${i + 1}:${speed(r)}`).join(' '));
  console.log('the named exceptions during each run, in % of one core:');
  for (const [i, r] of named.entries()) for (const [n] of sides) console.log(`  ${i + 1} ${n}: ${r[n]}`);
}
for (const line of saved.slow) console.log(line);
for (const line of lines) console.log(line);
