// From benchmarks/, plan six pairs (12 observations), alternating which build goes first.
//   node paired-runs.mjs init scroll.jsonl 6 --order=AB,BA --zero=missed missed expected longestGap
//   node paired-runs.mjs json scroll.jsonl base 1 node scroll-adapter.mjs frames.json
//   node paired-runs.mjs compare scroll.jsonl
//   node scroll-adapter.mjs decide scroll.jsonl
// For live runs the command passed to "json" must also propagate the gesture/test exit status.
// "replay DIR" recomputes the historical pairs.jsonl campaign from raw files, not process status.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pair } from './paired-runs.mjs';

const plan = { runs: 6, order: ['AB', 'BA'], zero: ['missed'], rows: ['missed', 'expected', 'longestGap'] };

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

export function decide(samples) {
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
  const decision = extra <= 5 && longer.length <= 4 ? 'NO LARGE LOSS FOUND' : 'PROFILE';
  return { base, head, extra, longer, decision };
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
  const [action, file] = args;
  assert(args.length === 2 && ['decide', 'replay'].includes(action), 'expected FILE, decide LOG or replay DIR');
  if (action === 'replay') return decide(replay(file));
  const [declared, ...samples] = lines(file);
  assert.deepEqual(declared, plan, 'unexpected scroll plan');
  return decide(samples);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = main(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if (result.decision === 'PROFILE') process.exitCode = 1;
}
