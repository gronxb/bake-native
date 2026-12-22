import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide, measure } from './scroll-adapter.mjs';

const adapter = fileURLToPath(new URL('./scroll-adapter.mjs', import.meta.url));
const kit = fileURLToPath(new URL('./paired-runs.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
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
    longer: [1, 2, 3, 4],
    decision: 'NO LARGE LOSS FOUND',
  });
  runs[1].values.missed++;
  assert.equal(decide(runs).decision, 'PROFILE');
  runs[0].values.missed++;
  assert.equal(decide(runs).decision, 'NO LARGE LOSS FOUND');
  runs[9].values.longestGap++;
  assert.equal(decide(runs).decision, 'PROFILE');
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
  const init = cli(kit, 'init', log, '6', '--order=AB,BA', '--zero=missed', 'missed', 'expected', 'longestGap');
  assert.equal(init.status, 0, init.stderr);
  const plan = readFileSync(log, 'utf8');
  const run = (...args) => cli(kit, 'json', log, 'base', '1', process.execPath, ...args);
  const failed = run('-e', 'console.log(JSON.stringify({missed:0,expected:1,longestGap:17}));process.exitCode=7');
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /status 7/);
  assert.equal(readFileSync(log, 'utf8'), plan);
  const ok = run(adapter, raw);
  assert.equal(ok.status, 0, ok.stderr);
  assert.notEqual(cli(adapter, 'decide', log).status, 0);
  writeFileSync(
    log,
    plan +
      campaign()
        .map((r) => JSON.stringify(r))
        .join('\n') +
      '\n',
  );
  const result = cli(adapter, 'decide', log);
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
