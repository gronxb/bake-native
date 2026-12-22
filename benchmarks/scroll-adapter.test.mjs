import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide as decideWith, design, measure, totalRange } from './scroll-adapter.mjs';

const adapter = fileURLToPath(new URL('./scroll-adapter.mjs', import.meta.url));
const kit = fileURLToPath(new URL('./paired-runs.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const six = design(['6', '5', '4']);
const decide = (samples) => decideWith(six, samples);
const frame = [1, 1 / 60, 1 / 60, 0, 0, 0];

test('60 Hz intervals use elapsed seconds and report the longest gap in ms', () => {
  assert.deepEqual(measure([frame, [2, 0.05, 1 / 60]]), { missed: 2, expected: 4, longestGap: 50 });
  assert.equal(measure([frame]).missed, 0);
});

test('reject malformed, non-positive, nonfinite and out-of-order frame times', () => {
  for (const trace of [[], [null], [[1, 1]], [frame, frame], [frame, [0.5, 1, 1]], [[1, Number.MAX_VALUE, 1]]]) {
    assert.throws(() => measure(trace));
  }
  for (const column of [0, 1, 2]) {
    for (const value of [NaN, Infinity, -Infinity, null, '1', 0, -1]) {
      assert.throws(() => measure([frame.with(column, value)]), /invalid frame time/);
    }
  }
});

function campaign() {
  return Array.from({ length: 6 }, (_, i) => {
    const base = { run: i + 1, side: 'base', values: { missed: 0, expected: 60, longestGap: 17 } };
    const head = {
      run: i + 1,
      side: 'head',
      values: { missed: i === 0 ? 5 : 0, expected: 60, longestGap: i < 4 ? 20 : 17 },
    };
    return i % 2 ? [head, base] : [base, head];
  }).flat();
}

test('both limits are inclusive, ties do not count, and either excess triggers profiling', () => {
  const runs = campaign();
  assert.deepEqual(decide(runs), {
    base: { missed: 0, expected: 360 },
    head: { missed: 5, expected: 360 },
    extra: 5,
    range: [0, 15],
    longer: [1, 2, 3, 4],
    decision: 'NO LARGE LOSS FOUND',
    note: 'PASS, but a loss of more than 5 frames is not excluded (95% range 0 to 15)',
  });
  runs[1].values.missed++;
  assert.equal(decide(runs).decision, 'PROFILE');
  runs[0].values.missed++;
  assert.equal(decide(runs).decision, 'NO LARGE LOSS FOUND');
  runs[9].values.longestGap++;
  assert.equal(decide(runs).decision, 'PROFILE');
});

// One pair per missed-frame difference. Head has the longer gap in the first "longer" pairs.
function pairsOf(differences, longer = 0) {
  return differences.flatMap((d, i) => {
    const run = i + 1;
    const base = { run, side: 'base', values: { missed: Math.max(0, -d), expected: 200, longestGap: 17 } };
    const head = {
      run,
      side: 'head',
      values: { missed: Math.max(0, d), expected: 200, longestGap: i < longer ? 20 : 17 },
    };
    return i % 2 ? [head, base] : [base, head];
  });
}
const twelve = design(['12', '10', '8']);
const ones = (n) => Array.from({ length: 12 }, (_, i) => (i < n ? 1 : 0));

test('12 pairs pass at 10 extra frames and 8 longer gaps, and either excess triggers profiling', () => {
  assert.equal(decideWith(twelve, pairsOf(ones(10), 8)).decision, 'NO LARGE LOSS FOUND');
  assert.equal(decideWith(twelve, pairsOf(ones(11), 8)).decision, 'PROFILE');
  assert.equal(decideWith(twelve, pairsOf(ones(10), 9)).decision, 'PROFILE');
});

test('a pass whose range reaches above the limit says that a larger loss is not excluded', () => {
  const wide = decideWith(twelve, pairsOf(ones(10)));
  assert.deepEqual(wide.range, [7, 12]);
  assert.equal(wide.note, 'PASS, but a loss of more than 10 frames is not excluded (95% range 7 to 12)');
  const narrow = decideWith(twelve, pairsOf(ones(0)));
  assert.deepEqual(narrow.range, [0, 0]);
  assert.equal(narrow.note, undefined);
});

test('a range from a clear gain to a large loss cannot answer, whatever the totals say', () => {
  const spread = [9, -9, 9, -9, 9, -9, 9, -9, 9, -9, 9, -9];
  const result = decideWith(twelve, pairsOf(spread));
  assert.equal(result.extra, 0);
  assert(result.range[0] < -10 && result.range[1] > 10);
  assert.equal(result.decision, 'CANNOT ANSWER');
  assert.equal(result.note, undefined);
  assert.equal(decideWith(twelve, pairsOf(spread.with(1, 9), 12)).decision, 'CANNOT ANSWER');
  // Both ends must be beyond 10. A range that ends exactly there still answers.
  const edge = (d) => decideWith(twelve, pairsOf(Array.from({ length: 12 }, (_, i) => (i % 2 ? -d : d))));
  assert.deepEqual(edge(1).range, [-6, 6]);
  assert.equal(edge(1).decision, 'NO LARGE LOSS FOUND');
});

test('the 95% range equals a count of every possible draw', () => {
  for (const differences of [
    [5, 0, 0, 0, 0, 0],
    [1, -2, 1, 2, 3, 0],
    [-4, 7, 0, 0, 2, -1],
  ]) {
    let sums = [0];
    for (let i = 0; i < 6; i++) sums = sums.flatMap((sum) => differences.map((d) => sum + d));
    const sorted = sums.sort((a, b) => a - b);
    const tail = Math.ceil(sorted.length / 40);
    assert.deepEqual(totalRange(differences), [sorted[tail - 1], sorted.at(-tail)]);
    assert.deepEqual(
      totalRange(differences.map((d) => -d)),
      [-sorted.at(-tail), -sorted[tail - 1]].map((v) => v + 0),
    );
  }
});

test('the same build on both sides only reports', () => {
  const result = decideWith(design(['6', 'report']), pairsOf([20, 20, 20, 20, 20, 20], 6));
  assert.equal(result.decision, 'REPORT ONLY');
  assert.equal(result.extra, 120);
  assert.deepEqual(result.range, [120, 120]);
  assert.equal(result.note, undefined);
});

test('init fixes the design in the log and decide refuses any other', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'scroll-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, args, samples) => {
    const log = join(dir, name);
    const init = cli(adapter, 'init', log, ...args);
    assert.equal(init.status, 0, init.stderr);
    assert.notEqual(cli(adapter, 'init', log, ...args).status, 0, 'init must not overwrite a log');
    writeFileSync(log, samples.map((r) => JSON.stringify(r) + '\n').join(''), { flag: 'a' });
    return log;
  };
  const log = write('twelve.jsonl', ['12', '10', '8'], pairsOf(ones(10), 8));
  assert.equal(cli(adapter, 'decide', log, '12', '10', '8').status, 0);
  const others = [[], ['6', '5', '4'], ['12', '11', '8'], ['12', '10', '9'], ['12', 'report'], ['12', '10']];
  for (const other of others) {
    const refused = cli(adapter, 'decide', log, ...other);
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, '');
  }
  const loss = write('loss.jsonl', ['12', '10', '8'], pairsOf(ones(11)));
  assert.equal(cli(adapter, 'decide', loss, '12', '10', '8').status, 1);
  const wide = write('wide.jsonl', ['12', '10', '8'], pairsOf(Array.from({ length: 12 }, (_, i) => (i % 2 ? -9 : 9))));
  assert.equal(cli(adapter, 'decide', wide, '12', '10', '8').status, 2);
  const same = write('same.jsonl', ['6', 'report'], pairsOf([3, 0, 0, 0, 0, 0]));
  assert.equal(cli(adapter, 'decide', same, '6', 'report').status, 0);
  assert.equal(cli(adapter, 'decide', same, '6', '5', '4').status, 1);
  for (const bad of [
    ['0', 'report'],
    ['x', '5', '4'],
    ['6', '-1', '4'],
    ['6', '5', '6'],
    ['6', '5', '4', '1'],
  ]) {
    assert.throws(() => design(bad));
  }
});

test('the shared plan rejects missing, duplicated and reordered runs and invalid metrics', () => {
  const runs = campaign();
  assert.throws(() => decide(runs.slice(0, -1)), /missing/);
  assert.throws(() => decide(runs.with(1, runs[0])), /duplicate/);
  assert.throws(() => decide(runs.toReversed()), /order/);
  for (const [key, value] of [
    ['missed', 1.5],
    ['missed', 60],
    ['expected', 0],
    ['longestGap', 0],
    ['longestGap', NaN],
  ]) {
    const samples = campaign();
    samples[0].values[key] = value;
    assert.throws(() => decide(samples));
  }
  for (const r of runs) delete r.values.expected;
  assert.throws(() => decide(runs), /missing.*expected/);
});

test('the JSON runner discards output on failure and the decision requires a complete plan', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'scroll-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'scroll.jsonl');
  const raw = join(dir, 'frames.json');
  writeFileSync(raw, JSON.stringify([frame]));
  const init = cli(adapter, 'init', log, '6', '5', '4');
  assert.equal(init.status, 0, init.stderr);
  const plan = readFileSync(log, 'utf8');
  const run = (...args) => cli(kit, 'json', log, 'base', '1', process.execPath, ...args);
  const failed = run('-e', 'console.log(JSON.stringify({missed:0,expected:1,longestGap:17}));process.exitCode=7');
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /status 7/);
  assert.equal(readFileSync(log, 'utf8'), plan);
  const ok = run(adapter, raw);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(cli(adapter, 'decide', log, '6', '5', '4').stderr, /missing/);
  writeFileSync(
    log,
    plan +
      campaign()
        .map((r) => JSON.stringify(r))
        .join('\n') +
      '\n',
  );
  const result = cli(adapter, 'decide', log, '6', '5', '4');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).extra, 5);
});

test('replay reads raw frames and detects the same trace under a different run ID', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'scroll-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entries = campaign().map(({ run, side }, i) => {
    const label = 'p' + run + 'a1';
    const build = side === 'base' ? 'main' : 'pool';
    const folder = join(dir, label + '-' + build);
    mkdirSync(folder);
    writeFileSync(join(folder, 'frames.json'), JSON.stringify([frame.with(0, i + 1)]));
    return { label, build };
  });
  const pairs = [];
  for (let i = 0; i < entries.length; i += 2) pairs.push(JSON.stringify(entries.slice(i, i + 2)));
  writeFileSync(join(dir, 'pairs.jsonl'), pairs.join('\n'));
  const result = cli(adapter, 'replay', dir);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).head, { missed: 0, expected: 6 });
  writeFileSync(join(dir, 'p6a1-main', 'frames.json'), JSON.stringify([frame]));
  const duplicate = cli(adapter, 'replay', dir);
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /duplicate raw run/);
});
