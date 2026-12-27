import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { look, preflight, newSince, marksOf } from './beside.mjs';
import { patternsOf } from './host-processes.mjs';

const runner = 'npm exec example-mcp';
const protocol = 'node /synthetic/bin/example-mcp';
function snapshot({
  command = runner,
  children = [protocol],
  other = false,
  at = 0,
  rate = 0,
  advisory = true,
  present = true,
} = {}) {
  function row(id, parent, cmd, ticks = 0) {
    return [id, parent, 'test', 'Sun Dec 27 12:00:00 2026', '0:' + (ticks / 100).toFixed(2).padStart(5, '0'), cmd].join(
      ' ',
    );
  }
  return look({
    self: 12,
    user: 'test',
    lanes: [],
    advisory,
    patterns: patternsOf('agent # agent: synthetic launcher'),
    sample: () => ({ at, busy: at }),
    ps: () =>
      [
        row(10, 1, 'agent'),
        row(11, 10, 'python3 supervisor.py'),
        row(12, 11, 'node sampler.mjs'),
        ...(other ? [row(13, 1, 'agent')] : []),
        ...(present
          ? [
              row(20, other ? 13 : 10, command, (rate * at) / 1000),
              ...children.map((child, i) => row(21 + i, 20, child)),
            ]
          : []),
      ].join('\n'),
  });
}

function check(options) {
  let at = 0,
    message;
  const code = preflight(
    '',
    true,
    () => snapshot({ ...options, at }),
    {
      now: () => at,
      sleep: (ms) => {
        at += ms;
      },
    },
    (s) => {
      message = s;
    },
  );
  return { code, at, message };
}
for (const command of ['npx tsc', 'npm install', 'pnpm test', 'npm exec example-mcp --build']) {
  test(command + ' refuses immediately even beside a protocol child', () => {
    const r = check({ command });
    assert.equal(r.code, 79);
    assert.equal(r.at, 0);
  });
}
test('another agent cannot claim the launcher exception', () => {
  const r = check({ other: true });
  assert.equal(r.code, 79);
  assert.equal(r.at, 0);
});
test('a compiler child, missing child or unrecognized child disqualifies the runner', () => {
  for (const children of [[protocol, 'rustc src.rs'], ['rustc src.rs'], [], ['node /synthetic/ordinary.js']]) {
    const r = check({ children });
    assert.equal(r.code, 79);
    assert.equal(r.at, 0);
  }
});
test('a helper at 3% refuses by CPU after 20 samples', () => {
  const r = check({ rate: 3 });
  assert.equal(r.code, 79);
  assert.equal(r.at, 600000);
  assert.match(r.message, /peak=3.000% .*loads=0 intervals=20/);
});
test('an idle launcher helper remains in the CPU sample and passes', () => {
  const r = check({});
  assert.equal(r.code, 0);
  assert.equal(r.at, 30000);
  assert.match(r.message, /CPU count=2 peak=0.000% .*loads=0/);
  assert.doesNotMatch(r.message, /synthetic|example-mcp|npm/);
});
test('a helper appearing during a pair marks only its CPU interval; the binding agent still blocks', () => {
  const a = snapshot({ present: false }),
    b = snapshot({ at: 30000, rate: 3 }),
    c = snapshot({ at: 60000, present: false });
  assert.deepEqual(marksOf([newSince(a, b), newSince(b, c)]), { pairs: [1], load: false, unknown: false });
  assert.equal(check({ advisory: false }).code, 78);
});

import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { onlyKnown } from './host-processes.mjs';

test('every forbidden word in exec arguments disqualifies a helper', () => {
  for (const word of ['build', 'install', 'test', 'run', 'compile']) {
    assert.equal(check({ command: runner + ' ' + word }).at, 0);
  }
});
test('the preliminary process gate uses the same direct-parent and child checks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mock-runner-'));
  const path = join(dir, 'rules');
  const row = (pid, parent, command) => [pid, parent, userInfo().username, command].join(' ');
  const ps = (parent, command, child) => () =>
    [
      row(90001, 1, 'agent'),
      row(90002, 1, 'agent'),
      row(process.pid, 90001, 'node sampler.mjs'),
      row(90003, parent, command),
      row(90004, 90003, child),
    ].join('\n');
  try {
    writeFileSync(path, 'agent # agent: synthetic');
    assert.doesNotThrow(() => onlyKnown(path, ps(90001, runner, protocol)));
    assert.throws(() => onlyKnown(path, ps(90002, runner, protocol)), /load count/);
    assert.throws(() => onlyKnown(path, ps(90001, runner, 'node /synthetic/tsc')), /load count/);
    assert.throws(() => onlyKnown(path, ps(90001, 'pnpm test', protocol)), /load count/);
  } finally {
    unlinkSync(path);
    rmdirSync(dir);
  }
});
