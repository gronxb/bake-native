// For scroll.sh: the limits of #738, fixed before any number existed.
//   judge.mjs init <log.jsonl>                      the plan: PAIRS pairs (12), taking turns in who goes first
//   judge.mjs values <out.json of frames.mjs>       the numbers of one observation
//   judge.mjs control <log> <control.json>          the old side against itself: which measures can answer. Exit status 0, or 2 when none can
//   judge.mjs change <log> <control.json>           exit status 0 within the limits, 1 TOO SLOW or ABOVE 3 %, 2 CANNOT ANSWER
// It uses paired-runs.mjs and scroll-adapter.mjs of the shared kit, whose folder is in SHARED. With WORK_TIMES=none only missed frames count.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CONTROL, steady, verdictOf } from '../style-order/verdict.mjs';
import { WORK_FIELDS } from './frames.mjs';

/** The control gives the number, and it is fixed before the new build runs. The plan in the log, and scroll.sh, refuse another one afterwards. */
export const PAIRS = Number(process.env.PAIRS ?? 12);
if (!Number.isInteger(PAIRS) || PAIRS < 12 || PAIRS % 2) throw new Error('PAIRS is an even number from 12');
const MISSED = Math.floor((10 * PAIRS) / 12); // more in total: 10 for 12 pairs
const LONGER = Math.floor((8 * PAIRS) / 12); // pairs: 8 of 12
const TIMES = ['mainMedian', 'renderMedian', 'main90', 'render90'];
const FRAMES = ['missed', 'expected', 'longestGap'];
const NAMES = {
  mainMedian: 'work of the main thread, median',
  renderMedian: 'work of the render thread, median',
  main90: 'work of the main thread, 90th percentile',
  render90: 'work of the render thread, 90th percentile',
  missed: 'missed frames',
};
export const planOf = (times) => ({
  runs: PAIRS,
  rows: times ? [...FRAMES, ...TIMES, 'unusual'] : FRAMES,
  order: ['AB', 'BA'],
  zero: ['missed', 'unusual'],
});

const total = (pairs, side) => pairs.reduce((sum, pair) => sum + pair[side], 0);
/** Missed frames of both sides, and in how many pairs the longest gap is longer on the second and on the first side. */
export function missedOf({ missed, longestGap }) {
  const [base, head] = [total(missed, 0), total(missed, 1)];
  const longer = longestGap.filter(([a, b]) => b > a).length;
  const shorter = longestGap.filter(([a, b]) => a > b).length;
  return { base, head, longer, shorter };
}

/**
 * For each measure whether the old side against itself stays within the limits, in both directions. `summary` is that of paired-runs.mjs: the
 * median of the paired differences in %, and its 95 % range. Missed frames and the longest gap have no range, only fixed limits.
 */
export function control(rows, summary) {
  const found = {};
  for (const name of TIMES.filter((row) => rows[row])) {
    const { low, high } = summary(rows[name]);
    found[name] = steady(low, high);
  }
  const { base, head, longer, shorter } = missedOf(rows);
  found.missed = Math.abs(head - base) <= MISSED && Math.max(longer, shorter) <= LONGER;
  return found;
}

/** The pairs a control needs for a range of 3 points: the width falls with the root of the number. needed() in gate.py takes twice that number. */
export const needed = ({ low, high }) => Math.max(PAIRS, 2 * Math.ceil((PAIRS * ((high - low) / 3) ** 2) / 2));

/** { measure: 'ok' | 'TOO SLOW' | 'ABOVE 3 %' | 'CANNOT ANSWER (...)' }, and the exit status. A 90th percentile that cannot answer is only reported. */
export function judge(able, rows, summary) {
  const answers = {};
  for (const name of [...TIMES.filter((row) => rows[row]), 'missed']) {
    if (!able[name]) answers[name] = CONTROL;
    else if (name === 'missed') {
      const { base, head, longer } = missedOf(rows);
      answers[name] = head - base > MISSED || longer > LONGER ? 'TOO SLOW' : 'ok';
    } else {
      const { low, high } = summary(rows[name]);
      answers[name] = verdictOf([low, high], [0, 0]); // the control has already been judged
    }
  }
  const all = Object.entries(answers);
  const slow = all.some(([, answer]) => answer === 'TOO SLOW' || answer === 'ABOVE 3 %');
  const open = all.some(([name, answer]) => answer.startsWith('CANNOT ANSWER') && !name.endsWith('90'));
  return { answers, status: slow ? 1 : open ? 2 : 0 };
}

function print(rows, summary, answers) {
  for (const [name, answer] of Object.entries(answers)) {
    if (name === 'missed') {
      const { base, head, longer, shorter } = missedOf(rows);
      console.log(
        `${NAMES.missed}: ${base} of ${total(rows.expected, 0)} -> ${head} of ${total(rows.expected, 1)}, longest gap longer in ${longer} and ` +
          `shorter in ${shorter} of ${PAIRS} pairs: ${answer}`,
      );
      continue;
    }
    const s = summary(rows[name]);
    const range = `${s.change.toFixed(2)} % [${s.low.toFixed(2)}, ${s.high.toFixed(2)}]`;
    console.log(`${NAMES[name]}: ${s.base.toFixed(3)} -> ${s.head.toFixed(3)} ms, ${range}: ${answer}`);
  }
  if (!rows.unusual) return console.log('work times: this device does not give them, only the missed frames count');
  console.log(`frames with a flag, not in the work times: ${total(rows.unusual, 0)} -> ${total(rows.unusual, 1)}`);
  console.log('The two threads overlap: their times are judged one by one and must not be added up.');
  console.log(`main thread: ${WORK_FIELDS.main}. Render thread: ${WORK_FIELDS.render}.`);
  console.log('Work outside a frame is not measured. On an emulator the render thread says little about a phone.');
}

async function main([action, file, saved]) {
  const times = process.env.WORK_TIMES !== 'none';
  if (action === 'init') return void writeFileSync(file, JSON.stringify(planOf(times)) + '\n', { flag: 'wx' });
  const shared = (name) => import(pathToFileURL(`${process.env.SHARED}/${name}.mjs`).href);
  if (action === 'values') {
    const { frames, work } = JSON.parse(readFileSync(file, 'utf8'));
    if (times !== Boolean(work)) throw new Error('work times in one of the observations only');
    return console.log(JSON.stringify({ ...(await shared('scroll-adapter')).measure(frames), ...work }));
  }
  const { pair, summary } = await shared('paired-runs');
  const [plan, ...samples] = readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  if (JSON.stringify(plan) !== JSON.stringify(planOf(times))) throw new Error('another plan');
  const rows = pair(plan, samples);
  if (action === 'control') {
    const able = control(rows, summary);
    writeFileSync(saved, JSON.stringify(able), { flag: 'wx' });
    print(
      rows,
      summary,
      Object.fromEntries(Object.entries(able).map(([k, v]) => [k, v ? 'can answer' : CONTROL])),
    );
    const more = Math.max(...TIMES.filter((row) => rows[row] && !row.endsWith('90')).map((row) => needed(summary(rows[row]))));
    console.log(more > PAIRS ? `pairs: ${more}, by the wider of the two medians` : `pairs: ${PAIRS} are enough`);
    process.exitCode = Object.entries(able).some(([name, ok]) => ok && !name.endsWith('90')) ? 0 : 2;
    return;
  }
  if (action !== 'change') throw new Error('init, values, control or change');
  const { answers, status } = judge(JSON.parse(readFileSync(saved, 'utf8')), rows, summary);
  print(rows, summary, answers);
  process.exitCode = status;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
