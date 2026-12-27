import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, unlinkSync, rmdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { patternsOf } from '../benchmarks/text-mount/host-processes.mjs';
import { diagnostic } from './refusal.mjs';

function check(extra, code, records, advisory = true) {
  const folder = mkdtempSync(join(tmpdir(), 'fake-load-'));
  const row = (pid, parent, cmd, seconds = 0) =>
    [pid, parent, 'test', 'Sun Dec 27 12:00:00 2026', '0:' + seconds.toFixed(2).padStart(5, '0'), cmd].join(' ');
  const messages = [];
  let t = 0;
  try {
    const result = diagnostic({
      user: 'test',
      self: 20,
      folder,
      advisory,
      patterns: patternsOf('/synthetic/agent # agent: fictional'),
      clock: {
        now: () => t,
        sleep: (ms) => {
          t += ms;
        },
      },
      sample: () => ({ at: t, busy: t }),
      ps: () => [row(10, 1, '/synthetic/agent'), row(20, 10, 'node test.mjs'), ...extra(row, t)].join('\n'),
      say: (s) => messages.push(s),
    });
    assert.equal(result, code);
    const files = readdirSync(folder);
    assert.equal(files.length, records.length ? 1 : 0);
    if (files.length) {
      const file = join(folder, files[0]);
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), records);
    }
    assert.doesNotMatch(messages.join(''), /synthetic|private|npm|package|sibling|child/);
  } finally {
    for (const f of readdirSync(folder)) unlinkSync(join(folder, f));
    rmdirSync(folder);
  }
}
test('first snapshot has no CPU delta and only the local class describes a sibling', () => {
  check((row) => [row(30, 10, 'npm exec private')], 79, [{ kind: 'package (sibling)', cpu: null }]);
});
test('a new compiler at the end of the interval gets its one-core share', () => {
  check((row, t) => (t ? [row(31, 20, 'cargo build private', 0.3)] : []), 79, [{ kind: 'build (child)', cpu: 1 }]);
});
test('no local output after a passing baseline', () => check(() => [], 0, []));
test('only the aggregate survives a CPU refusal', () => {
  check((row, t) => [row(51, 1, '/synthetic/private', (t * 0.03) / 1000)], 79, [{ kind: 'unlisted', cpu: 3 }]);
});
test('the launching agent blocks a binding baseline even while idle', () => {
  check(() => [], 78, [{ kind: 'agent (ancestor)', cpu: 0 }], false);
});
