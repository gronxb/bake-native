// From benchmarks/, plan 12 pairs (24 observations), alternating which build goes first.
//   node scroll-adapter.mjs init scroll.jsonl 12 10 8
//   node paired-runs.mjs json scroll.jsonl base 1 node scroll-adapter.mjs frames.json
//   node paired-runs.mjs compare scroll.jsonl
//   node scroll-adapter.mjs decide scroll.jsonl 12 10 8
// "12 10 8" is the design: pairs, most extra missed frames in total, most pairs whose longest gap
// is longer on head. init writes it into the log. decide refuses a log with another design.
// For the same build on both sides use "6 report": it prints the numbers without pass or fail.
// Exit status: 0 pass or report, 1 PROFILE or an invalid log, 2 CANNOT ANSWER.
// For live runs the command passed to "json" must also propagate the gesture/test exit status.
// "replay DIR" recomputes the historical pairs.jsonl campaign from raw files, not process status.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pair } from './paired-runs.mjs';

const count = (value) => {
  assert(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)), 'invalid design number ' + value);
  return Number(value);
};

// The arguments after LOG, as the first line of the log.
export function design([pairs, ...limits]) {
  const runs = count(pairs);
  assert(runs > 0, 'invalid pair count');
  let gate = 'report';
  if (limits.length !== 1 || limits[0] !== 'report') {
    assert(limits.length === 2, 'expected PAIRS MAX_EXTRA MAX_LONGER or PAIRS report');
    const [maxExtra, maxLonger] = limits.map(count);
    assert(maxLonger < runs, 'the longest-gap limit must be below the pair count');
    gate = { maxExtra, maxLonger };
  }
  return { runs, order: ['AB', 'BA'], zero: ['missed'], rows: ['missed', 'expected', 'longestGap'], gate };
}

// CADisplayLink rows start with timestamp, elapsed seconds, target interval seconds.
// Offset and gesture flags follow them and can legitimately be zero.
export function measure(frames) {
  assert(Array.isArray(frames) && frames.length > 0, 'empty frame trace');
  let missed = 0;
  let longestGap = 0;
  let previous = 0;
  for (const [i, frame] of frames.entries()) {
    assert(Array.isArray(frame), 'invalid frame ' + i);
    for (const field of [0, 1, 2]) {
      assert(Number.isFinite(frame[field]) && frame[field] > 0, 'invalid frame time at ' + i + ',' + field);
    }
    const [timestamp, elapsed] = frame;
    assert(timestamp > previous, 'non-increasing timestamp at frame ' + i);
    previous = timestamp;
    missed += Math.max(0, Math.round(elapsed * 60) - 1);
    longestGap = Math.max(longestGap, elapsed * 1000);
  }
  const expected = frames.length + missed;
  assert(Number.isSafeInteger(expected) && Number.isFinite(longestGap), 'frame metrics overflow');
  return { missed, expected, longestGap };
}

// 95% range of the total difference when whole pairs are drawn again with replacement.
// It counts every one of the n^n possible draws, so there is no random seed. Each tail outside
// the range holds less than 2.5% of the draws.
export function totalRange(differences) {
  let sums = new Map([[0, 1n]]);
  for (let draw = 0; draw < differences.length; draw++) {
    const next = new Map();
    for (const [sum, ways] of sums) {
      for (const d of differences) next.set(sum + d, (next.get(sum + d) ?? 0n) + ways);
    }
    sums = next;
  }
  const all = BigInt(differences.length) ** BigInt(differences.length);
  const bound = (sorted) => {
    let ways = 0n;
    return sorted.find((sum) => (ways += sums.get(sum)) * 40n >= all);
  };
  const ascending = [...sums.keys()].sort((a, b) => a - b);
  return [bound(ascending), bound(ascending.toReversed())];
}

// A clear gain is as large as the loss limit: more than maxExtra fewer missed frames on head.
function judge({ maxExtra, maxLonger }, extra, longer, [low, high]) {
  if (low < -maxExtra && high > maxExtra) return { decision: 'CANNOT ANSWER' };
  if (extra > maxExtra || longer > maxLonger) return { decision: 'PROFILE' };
  const decision = 'NO LARGE LOSS FOUND';
  if (high <= maxExtra) return { decision };
  const note = `PASS, but a loss of more than ${maxExtra} frames is not excluded (95% range ${low} to ${high})`;
  return { decision, note };
}

export function decide(plan, samples) {
  const { missed, expected, longestGap } = pair(plan, samples);
  const totals = (side) => {
    let drops = 0;
    let frames = 0;
    for (let i = 0; i < plan.runs; i++) {
      const m = missed[i][side],
        n = expected[i][side];
      assert(Number.isSafeInteger(m) && Number.isSafeInteger(n) && m < n, 'invalid frame counts');
      drops += m;
      frames += n;
    }
    assert(Number.isSafeInteger(frames), 'frame total overflow');
    return { missed: drops, expected: frames };
  };
  const base = totals(0);
  const head = totals(1);
  const extra = head.missed - base.missed;
  const longer = longestGap.flatMap(([a, b], i) => (b > a ? [i + 1] : []));
  const range = totalRange(missed.map(([a, b]) => b - a));
  const verdict = plan.gate === 'report' ? { decision: 'REPORT ONLY' } : judge(plan.gate, extra, longer.length, range);
  return { base, head, extra, range, longer, ...verdict };
}

function lines(file) {
  return readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
}

function replay(dir) {
  const seen = new Set();
  return lines(join(dir, 'pairs.jsonl')).flatMap((entries) => {
    assert(Array.isArray(entries) && entries.length === 2, 'missing or extra run in pair');
    return entries.map(({ label, build }) => {
      const match = /^p([1-6])a[1-9]\d*$/.exec(label);
      assert(match && (build === 'main' || build === 'pool'), 'invalid run identity');
      const file = join(dir, label + '-' + build, 'frames.json');
      const frames = JSON.parse(readFileSync(file, 'utf8'));
      const values = measure(frames);
      // A relabelled copy has the same timestamps. Equal summary metrics alone are fine.
      const times = JSON.stringify(frames.map((row) => row[0]));
      assert(!seen.has(times), 'duplicate raw run ' + file);
      seen.add(times);
      return { run: Number(match[1]), side: build === 'main' ? 'base' : 'head', values };
    });
  });
}

function main(args) {
  if (args.length === 1) return measure(JSON.parse(readFileSync(args[0], 'utf8')));
  const [action, file, ...numbers] = args;
  if (action === 'replay' && !numbers.length) return decide(design(['6', '5', '4']), replay(file));
  assert(['init', 'decide'].includes(action), 'expected FILE, init LOG DESIGN, decide LOG DESIGN or replay DIR');
  const plan = design(numbers);
  if (action === 'init') {
    writeFileSync(file, JSON.stringify(plan) + '\n', { flag: 'wx' });
    return plan;
  }
  const [declared, ...samples] = lines(file);
  assert.deepEqual(declared, plan, 'the log was planned with another design');
  return decide(plan, samples);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = main(process.argv.slice(2));
  console.log(JSON.stringify(result));
  process.exitCode = { PROFILE: 1, 'CANNOT ANSWER': 2 }[result.decision] ?? 0;
}
