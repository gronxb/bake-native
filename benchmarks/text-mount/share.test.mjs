import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { watcher, look, lanesOf, marksOf, besideLine } from './beside.mjs';
import { patternsOf } from './host-processes.mjs';

const line = (pid, command, ticks) =>
  pid + ' 1 test Mon Dec 21 01:02:03 2026 0:' + (ticks / 100).toFixed(2).padStart(5, '0') + ' ' + command;
function run(loads, agent = false, busy = 1800) {
  let at = 0;
  const clock = {
    now: () => at,
    sleep: (ms) => {
      at += ms;
    },
  };
  const state = () =>
    look({
      lanes: lanesOf('lane agent'),
      user: 'test',
      self: 12,
      patterns: patternsOf('/sample/worker # agent: test'),
      ps: () =>
        [
          line(12, 'node sampler', 0),
          ...loads.map((n, i) => line(50 + i, '/sample/private' + i + ' hidden', 500 + (at / 10000) * n)),
          ...(agent ? [line(71, '/sample/worker', 0)] : []),
        ].join('\n'),
      sample: () => ({ at, busy: at ? busy : 0 }),
    });
  return watcher('', state, clock);
}
test('quiet unlisted programs pass, including exactly 2% each and 10% total', () => {
  assert.deepEqual(run([20, 20, 20, 20, 20])(), []);
});
test('a single program over 2% blocks the baseline with only a numeric summary', () => {
  assert.throws(run([21]), /^Error: NOT STARTED: CPU count=1 peak=2.100% sum=2.100%/);
});
test('six individually quiet programs over 10% combined block the baseline', () => {
  assert.throws(run([17, 17, 17, 17, 17, 17]), /^Error: NOT STARTED: CPU count=6 peak=1.700% sum=10.200%/);
});
test('a zero-CPU agent still blocks the baseline and its count is reported', () => {
  assert.throws(run([], true), /^Error: NOT STARTED: an agent still runs.*count=1/);
});

function step(ticks, elapsed = 10000, command = '/sample/private', extra = {}) {
  const rows = [line(12, 'node sampler', 0), line(52, command, ticks)];
  return look({
    lanes: lanesOf('lane agent'),
    user: 'test',
    self: 12,
    patterns: patternsOf('/sample/worker # agent: test'),
    ps: () => rows.join('\n'),
    sample: () => ({ at: elapsed, busy: elapsed * 2 }),
    ...extra,
  });
}

test('deltas over unequal intervals and a large machine residual mark only the busy pair', () => {
  const states = [step(400, 0), step(401, 1000), step(405, 2000), step(410, 12000)];
  const next = watcher('', () => states.shift(), { now: () => 0, sleep: () => {} });
  next();
  const looks = [next(), next()];
  assert.deepEqual(marksOf(looks).pairs, [1]);
  assert.equal(looks[0].find((x) => x.cpu).peak, 4);
  assert.equal(looks[1].find((x) => x.cpu).peak, 0.5);
  assert.equal(looks[1].find((x) => x.cpu).residual, 200);
  assert.doesNotMatch(JSON.stringify(looks) + besideLine(looks.flat()), /private|sample|hidden/);
});
test('zero CPU build and foreign device block even at baseline', () => {
  for (const cmd of ['cargo build', 'qemu-system-arm', 'launchd_sim']) {
    const snapshots = [step(0, 0, cmd), step(0, 1000, cmd)];
    assert.throws(
      watcher('', () => snapshots.shift(), { now: () => 0, sleep: () => {} }),
      /NOT STARTED: loads=[1-9]/,
    );
  }
});
test('a new device or build during a pair is load even when its CPU is zero', () => {
  for (const cmd of ['cargo build', 'qemu-system-arm']) {
    const snapshots = [step(0, 0), step(0, 1000), step(0, 2000, cmd)];
    const next = watcher('', () => snapshots.shift(), { now: () => 0, sleep: () => {} });
    next();
    assert.equal(marksOf([next()]).load, true);
  }
});
test('only the explicit advisory ignores an ancestor agent', () => {
  const input = {
    ps: () => line(15, '/sample/worker', 0) + '\n' + line(12, 'node sampler', 0).replace('12 1 ', '12 15 '),
  };
  assert.equal(step(0, 0, '', input).agents, 1);
  assert.equal(step(0, 0, '', { ...input, advisory: true }).agents, 0);
});

import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { userInfo, tmpdir } from 'node:os';
import { join } from 'node:path';
import { onlyKnown } from './host-processes.mjs';

const worker = 'node /synthetic/simlock/service.js';
const rule = 'node /synthetic/simlock/service[.]js$ # fixed standing service';
test('explicitly approved service is quiet at baseline and throughout a pair', () => {
  const states = [0, 1000, 2000].map((ms) => step(0, ms, worker, { patterns: patternsOf(rule) }));
  const next = watcher('', () => states.shift(), { now: () => 0, sleep: () => {} });
  next();
  assert.deepEqual(marksOf([next()]), { pairs: [], load: false, unknown: false });
});
test('onlyKnown uses the service rule and still rejects a build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-rule-')),
    file = join(dir, 'rules');
  try {
    writeFileSync(file, rule);
    const ps = (cmd) =>
      [process.pid + ' 1 ' + userInfo().username + ' node sampler', '999991 1 ' + userInfo().username + ' ' + cmd].join(
        '\n',
      );
    assert.doesNotThrow(() => onlyKnown(file, () => ps(worker)));
    assert.throws(() => onlyKnown(file, () => ps('cargo build')), /NOT STARTED/);
  } finally {
    unlinkSync(file);
    rmdirSync(dir);
  }
});
test('a build in the parent chain at zero CPU blocks even the advisory', () => {
  for (const advisory of [true, false]) {
    const input = {
      advisory,
      ps: () => line(15, 'cargo build', 0) + '\n' + line(12, 'node sampler', 0).replace('12 1 ', '12 15 '),
    };
    const states = [step(0, 0, '', input), step(0, 1000, '', input)];
    assert.throws(
      watcher('', () => states.shift(), { now: () => 0, sleep: () => {} }),
      /NOT STARTED: loads=1/,
    );
  }
});
test('imported checker does not expose paths or argv on a failed read', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {onlyKnown} from './host-processes.mjs';onlyKnown('/missing/synthetic-secret',()=>{throw Error('bad')})",
    ],
    { cwd: new URL('.', import.meta.url), encoding: 'utf8' },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid process sample/);
  assert.doesNotMatch(result.stderr + result.stdout, /synthetic-secret|file:|host-processes[.]mjs|ENOENT/);
});

import { main } from './beside.mjs';
import { readFileSync } from 'node:fs';
function sampleRun(changes, buildAt = Infinity) {
  const dir = mkdtempSync(join(tmpdir(), 'check-look-')),
    file = join(dir, 'state.json');
  let at = 0,
    ticks = 0,
    samples = 0,
    output = '',
    reason = '';
  const clock = {
    now: () => at,
    sleep: (ms) => {
      at += ms;
      ticks += changes[samples++] ?? changes.at(-1);
    },
  };
  const now = () => step(ticks, at, samples === buildAt ? 'cargo build' : '/sample/private');
  try {
    try {
      main(['look', file, 'fake'], { now, clock, say: (line) => (output = line) });
    } catch (err) {
      reason = err.message;
    }
    const { baseline } = JSON.parse(readFileSync(file, 'utf8'));
    return { baseline, at, reason, output };
  } finally {
    unlinkSync(file);
    rmdirSync(dir);
  }
}
test('two noisy 30-second samples then a quiet one persist all three before timing', () => {
  const { baseline, at, output, reason } = sampleRun([90, 120, 60]);
  assert.equal(reason, '');
  assert.equal(at, 90000);
  assert.deepEqual(
    baseline.map((x) => x.peak),
    [3, 4, 2],
  );
  assert.match(output, /intervals=3/);
});
test('continuous noise refuses at the ten minute boundary', () => {
  const { baseline, at, reason } = sampleRun([90]);
  assert.match(reason, /NOT STARTED.*intervals=20/);
  assert.equal(at, 600000);
  assert.equal(baseline.length, 20);
});
test('a build seen in the second interval refuses without a third sample', () => {
  const { baseline, at, reason } = sampleRun([90, 0, 0], 2);
  assert.match(reason, /NOT STARTED.*loads=1/);
  assert.equal(at, 60000);
  assert.equal(baseline.length, 2);
});

function cacheWatcher(command, ticksPerSample = 0) {
  let at = 0;
  const clock = { now: () => at, sleep: (ms) => (at += ms) };
  return watcher('', () => step((at / 30000) * ticksPerSample, at, command), clock);
}

test('the standing compiler cache passes at idle and still counts toward CPU', () => {
  for (const cmd of ['sccache', '/synthetic/bin/sccache']) {
    const states = [step(0, 0, cmd), step(0, 30000, cmd), step(0, 40000, cmd)];
    const next = watcher('', () => states.shift(), { now: () => 0, sleep: () => {} });
    next();
    const found = next();
    assert.equal(found.find((x) => x.cpu).count, 1);
    assert.deepEqual(marksOf([found]), { pairs: [], load: false, unknown: false });
  }
});

test('sccache rustc refuses immediately, including after an idle server baseline', () => {
  assert.throws(cacheWatcher('sccache rustc'), /NOT STARTED: loads=1 intervals=0/);
  const states = [step(0, 0, 'sccache'), step(0, 30000, 'sccache'), step(0, 40000, 'sccache rustc')];
  const next = watcher('', () => states.shift(), { now: () => 0, sleep: () => {} });
  next();
  assert.equal(marksOf([next()]).load, true);
});

test('a standing compiler cache above 2% refuses by CPU for the whole window', () => {
  assert.throws(cacheWatcher('sccache', 63), /NOT STARTED: CPU count=1 peak=2.100% .*loads=0 intervals=20/);
});
