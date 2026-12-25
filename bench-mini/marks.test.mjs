// node bench-mini/marks.test.mjs   Made-up rounds: which ones get an answer, and that a closed one shows no number.
import assert from 'node:assert/strict';
import { closedBy, watcher } from './beside.mjs';
import { goesOn, joined, LIMIT_MS, notOurs, partEnd, RUN_MS, runProgram, verdict, wholeGroup } from './marks.mjs';

let seed = 1;
const noise = (size) => 1 + size * (((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1);
const rows = ['tab, 0 attributes', 'tab, 4 attributes', 'read, 0', 'read, 4'];
/** 600 rounds. `change(name, row, pair)` is the factor of a program in a row. */
const rounds = (change = () => 1, size = 0.02) =>
  Array.from({ length: 600 }, (_, i) =>
    Object.fromEntries(
      ['before', 'control', 'after', 'mark'].map((name) => [
        name,
        Object.fromEntries(rows.map((row) => [row, 100 * noise(size) * change(name, row, i + 1)])),
      ]),
    ),
  );
const lane = { lane: 'x', at: '10:00:00' };
const tool = { process: 'tool', at: '10:00:00', listed: false };
const nothing = () => Array.from({ length: 600 }, () => ({ mark: '', found: [] }));
const seenWith = (at) => nothing().map((one, i) => ({ ...one, ...at[i + 1] }));
const last = ({ lines }) => lines.at(-1);
const none = joined([0], nothing());

// Two parts of 300 pairs. After one that broke off at 120 the next call goes to 300, not to 420.
assert.deepEqual(
  [0, 300, 120, 296].map((from) => partEnd(from, 300)),
  [300, 600, 300, 300],
);

// Where the parts of a whole row end when a group of four pairs takes `ms`, and how long the longest one is.
const row = (ms) => {
  const ends = [];
  let pairs = 0,
    longest = 0;
  while (pairs < 600) {
    const end = partEnd(pairs, 300);
    let time = 0;
    for (; goesOn(pairs, end, time); time += ms) pairs += 4;
    ends.push(pairs);
    longest = Math.max(longest, time);
  }
  return { ends, longest };
};
assert.equal(LIMIT_MS, 20 * 60_000);
assert.deepEqual(row(5_000).ends, [300, 600]);
// Too slow for 300 pairs in 20 minutes: the part stops, the next one goes on to 300, and no part crosses that end.
assert.deepEqual(row(24_000), { ends: [200, 300, 500, 600], longest: LIMIT_MS });

// A program that hangs in the second pair of a group: it is killed and the group is lost, the one before it stays.
assert.equal(RUN_MS, 60_000);
const node = (code, ms) => runProgram(process.execPath, ['-e', code], ms);
const kept = [[], []];
const fill = (hangs) => () => {
  const value = node(
    hangs && kept[0].length === 5 ? 'setInterval(() => {}, 1000)' : 'console.log(7)',
    hangs ? 2_000 : RUN_MS,
  );
  for (const list of kept) list.push(value);
};
assert.equal(await wholeGroup(kept, 4, fill(false)), true);
assert.equal(await wholeGroup(kept, 4, fill(true)), false);
assert.deepEqual(kept, [
  [7, 7, 7, 7],
  [7, 7, 7, 7],
]);
// Any other error is no hanging run and ends the script.
await assert.rejects(
  wholeGroup(kept, 4, () => node('process.exit(1)')),
  { status: 1 },
);

// The parts: a mark counts from the start of the whole row, and a process at the end of a part does not reach the next one.
const parts = joined(
  [0, 200, 400],
  seenWith({ 5: { found: [lane] }, 200: { found: [tool] }, 301: { found: [tool] }, 450: { mark: 'job' } }),
);
assert.deepEqual(parts, { pairs: [5, 200, 301, 302, 450], load: false, unknown: false });
assert.equal(joined([0, 200], seenWith({ 300: { found: [{ ...tool, process: 'cargo', load: true }] } })).load, true);
assert.equal(joined([0, 200], seenWith({ 300: { found: [{ unknown: true }] } })).unknown, true);
// Load that Audit decided is not ours marks its pair and the next one, also when the list knows the program.
const load = seenWith({
  300: { found: [{ ...tool, process: 'cargo', load: true }] },
  400: { found: [{ ...tool, listed: true, load: true }] },
});
assert.deepEqual(joined([0], notOurs(load)), { pairs: [300, 301, 400, 401], load: false, unknown: false });
assert.equal(joined([0], load).load, true);
// A program that starts in pair 3 and stays: 3 and 4 are marked, with the real looks one after the other.
const one = { key: '9 x', name: 'tool', listed: false, since: '10:00:00', load: false };
const running = [[], [], [], [one], [one], [one], [one]].map((processes) => ({ files: {}, processes }));
const look = watcher('', () => running.shift());
look();
assert.deepEqual(
  joined(
    [0],
    Array.from({ length: 6 }, () => ({ mark: '', found: look() })),
  ).pairs,
  [3, 4],
);
// A known program alone is no alarm.
assert.deepEqual(joined([0], seenWith({ 7: { found: [{ ...tool, listed: true }] } })).pairs, []);

assert.equal(last(verdict(rounds(), none)), 'PASS, control good');
// One bad row of four is enough.
const slow = (name, row) => (name === 'mark' && row === rows[2] ? 1.05 : 1);
assert.match(last(verdict(rounds(slow), none)), /^NOT PASSED/);
const drift = (name, row) => (name === 'control' && row === rows[3] ? 1.04 : 1);
assert.match(last(verdict(rounds(drift), none)), /^CANNOT ANSWER: the control/);
assert.match(last(verdict(rounds(undefined, 0.6), none)), /^CANNOT ANSWER: the control/);

const marksOn = (count) => ({ pairs: Array.from({ length: count }, (_, i) => i + 1), load: false, unknown: false });
const quietLook = verdict(rounds(), marksOn(90));
assert.equal(last(quietLook), 'PASS, control good');
assert.ok(quietLook.lines.includes('the same verdict without the 90 marked of 600 pairs'));
const closed = (result, reason) => {
  assert.equal(result.closed, true);
  assert.equal(result.lines.length, 1);
  assert.match(result.lines[0], reason);
  assert.doesNotMatch(result.lines[0], / us|%, 95/);
};
closed(verdict(rounds(), marksOn(91)), /91 of 600 pairs are marked/);
closed(verdict(rounds(), { ...none, load: true }), /^VOID/);
closed(verdict(rounds(), { ...none, unknown: true }), /a look failed/);
// 10 % marked pairs that decide the answer of one row: the middle is above 3 % only with them.
const edge = (name, row, pair) =>
  name === 'mark' && row === rows[0] ? (pair <= 60 ? 1.2 : pair % 9 < 4 ? 1.06 : 1) : 1;
closed(verdict(rounds(edge, 0.002), marksOn(60)), /the verdict is not the same/);

// A part ends the row early only for what no later pair can change.
assert.equal(closedBy(marksOn(90), 600), undefined);
assert.ok(closedBy(marksOn(91), 600));
console.log('marks: ok');
