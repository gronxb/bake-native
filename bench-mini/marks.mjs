// What was beside each pair, and #1028's verdict with all pairs and without the marked ones. The rules and the looks are
// shared code: beside.mjs and host-processes.mjs (b015), cleaned.py (80dc). RULES.txt says where they come from.
import { execFileSync } from 'node:child_process';
import { judgedTwice, marksOf, watcher } from './beside.mjs';
import { beside, startMarks } from './lib.mjs';

/** Looks once now. The function it returns looks after a pair: { found, mark }, to be kept with the pair. A look that fails throws. */
export function watch(lanes) {
  startMarks();
  const look = watcher(lanes);
  look();
  return (pair) => ({ mark: beside(pair), found: look() });
}

/** Where a part ends that starts after `from` pairs: at the next multiple of `size`, also after a part that broke off. */
export const partEnd = (from, size) => (Math.floor(from / size) + 1) * size;

/** No group starts later than this after the start of its part. Then the part ends like one that broke off, and no pair is lost. */
export const LIMIT_MS = 20 * 60_000;
export const goesOn = (pairs, end, ms) => pairs < end && ms < LIMIT_MS;

/** One run of a program: what it prints. A run over the limit is killed and throws with the code ETIMEDOUT. */
export const RUN_MS = 60_000;
export const runProgram = (exe, args = [], ms = RUN_MS) =>
  JSON.parse(execFileSync(exe, args, { encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL' }));

/** `size` pairs, or none: when a run went over its limit, `lists` are as before the group. Returns whether the group is there. */
export async function wholeGroup(lists, size, pair) {
  const before = lists.map((list) => list.length);
  try {
    for (let i = 0; i < size; i++) await pair();
    return true;
  } catch (error) {
    if (error.code !== 'ETIMEDOUT') throw error;
    lists.forEach((list, i) => (list.length = before[i]));
    return false;
  }
}

/** The marks of a row that ran in parts. `starts`: the number of pairs before each part. Nothing carries over from one part to the next. */
export function joined(starts, seen) {
  const parts = starts.map((from, i) =>
    marksOf(seen.slice(from, starts[i + 1] ?? seen.length).map(({ found }) => found)),
  );
  const pairs = new Set(parts.flatMap((part, i) => part.pairs.map((pair) => pair + starts[i])));
  seen.forEach(({ mark }, i) => mark && pairs.add(i + 1));
  return {
    pairs: [...pairs].sort((a, b) => a - b),
    load: parts.some(({ load }) => load),
    unknown: parts.some(({ unknown }) => unknown),
  };
}

/** Audit decided that no lane of ours ran the load that was seen: then it marks its pairs like any other program. */
export const notOurs = (seen) =>
  seen.map((one) => ({
    ...one,
    found: one.found.map((f) => (f.load ? { ...f, listed: false, load: false, decided: 'not ours' } : f)),
  }));

const middle = (l) => {
  const s = l.toSorted((a, b) => a - b),
    m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pc = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(1)} %`;

/** One row for some of its pairs. PASS: the upper end of the repair is at most +3 % and the control is good. */
function judgeRow(row, rounds) {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const lines = [`${row} (Mac mini): before ${middle(rounds.map((r) => r.before[row])).toFixed(1)} us`];
  let valid = true,
    pass = true;
  for (const name of ['control', 'after', 'mark']) {
    const d = rounds.map((r) => (r[name][row] / r.before[row] - 1) * 100);
    const boot = Array.from({ length: 4000 }, () => middle(d.map(() => d[random(d.length)]))).sort((a, b) => a - b);
    const [lo, hi] = [boot[100], boot[3899]];
    const time = middle(rounds.map((r) => r[name][row])).toFixed(1);
    lines.push(`  ${name}: ${time} us, ${pc(middle(d))}, 95 % range ${pc(lo)} to ${pc(hi)}`);
    if (name === 'control' && (hi - lo > 3 || lo < -3 || hi > 3)) valid = false;
    if (name === 'mark' && hi > 3) pass = false;
  }
  return { answer: !valid ? 'CANNOT ANSWER' : pass ? 'PASS' : 'NOT PASSED', lines };
}

const LAST = {
  PASS: 'PASS, control good',
  'NOT PASSED': 'NOT PASSED: an upper end is above +3 %, control good',
  'CANNOT ANSWER': 'CANNOT ANSWER: the control misses its limits',
};
/** The lines of the answer. When one row is closed, only the reasons: then nobody sees a number. */
export function verdict(rounds, marks) {
  const rows = Object.keys(rounds[0].before).map((row) => ({
    row,
    ...judgedTwice(marks, rounds.length, (keep) =>
      judgeRow(
        row,
        rounds.filter((_, i) => keep(i + 1)),
      ),
    ),
  }));
  const closed = rows.filter((one) => one.closed);
  if (closed.length) return { closed: true, lines: [...new Set(closed.map((one) => one.closed))] };
  const answers = rows.map((one) => one.all.answer);
  const worst = ['CANNOT ANSWER', 'NOT PASSED', 'PASS'].find((answer) => answers.includes(answer));
  return { closed: false, lines: [...rows.flatMap((one) => one.all.lines), rows[0].said, LAST[worst]] };
}
