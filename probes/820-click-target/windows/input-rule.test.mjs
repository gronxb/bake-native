// node --test probes/820-click-target/windows/input-rule.test.mjs   (opens no window and sends no input)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, linkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CAUSES, createGuard, expectedInputs, parseInput } from './input-rule.mjs';

const T = 1_790_000_000_000;
const down = { kind: 'key down', key: 18, at: T };
const up = { kind: 'key up', key: 18, at: T };
const line = (kind, key, at) => `program ${kind},${key},${at},0`;

function guard(log, extra = {}) {
  const stops = [];
  return { stops, ...{ g: createGuard({ readLog: () => log, stop: (why) => stops.push(why), later: (f) => f(), ...extra }) } };
}

test('a marked input without a line stops the run', () => {
  const { g, stops } = guard([]);
  g.input(line('key down', 18, T));
  assert.equal(stops.length, 1);
  assert.match(stops[0], /no line of the runner/);
});

test('a marked input without a line ends a real process', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const ended = new Promise((done) => child.on('exit', done));
  createGuard({ readLog: () => [], stop: () => execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)]) }).input(line('key down', 18, T));
  await ended;
});

test('an input with its line passes, and each line covers one input', () => {
  const { g, stops } = guard([down, up]);
  g.input(line('key down', 18, T + 100));
  g.input(line('key up', 18, T + 100));
  assert.deepEqual(stops, []);
  g.input(line('key down', 18, T + 100));
  assert.equal(stops.length, 1);
});

for (const [what, text] of [
  ['another key', line('key down', 17, T)],
  ['another kind', line('mouse', 18, T)],
  ['the release instead of the press', line('key up', 18, T)],
  ['101 ms late', line('key down', 18, T + 101)],
  ['101 ms early', line('key down', 18, T - 101)],
  ['a real keyboard at the same time', 'device key'],
  ['a real mouse at the same time', 'device mouse'],
  ['a line nobody knows', 'program key down,18'],
  ['the watcher failed', 'ERROR no hook'],
]) {
  test(`${what} stops the run`, () => {
    const { g, stops } = guard([down]);
    g.input(text);
    assert.equal(stops.length, 1);
  });
}

test('the idle time finds an input that the hook missed', () => {
  const missed = guard([down], { now: () => T + 200 });
  missed.g.idle(400_000);
  missed.g.idle(400_200);
  assert.deepEqual(missed.stops, []);
  missed.g.idle(150);
  assert.equal(missed.stops.length, 1);

  const seen = guard([down], { now: () => T + 200 });
  seen.g.idle(400_000);
  seen.g.input(line('key down', 18, T + 50));
  seen.g.idle(150);
  assert.deepEqual(seen.stops, []);
});

test('a watcher that ended stops the run', () => {
  const { g, stops } = guard([]);
  g.blind('watch-input.ps1');
  assert.equal(stops.length, 1);
});

test('no command is known to send an input yet, so nothing passes', () => {
  assert.deepEqual(CAUSES, {});
  assert.deepEqual(expectedInputs('{"id":1,"cmd":"uia-act","pattern":"tap"}', T), []);
  const causes = { 'uia-act tap': [{ kind: 'key down', key: 18 }] };
  assert.deepEqual(expectedInputs('{"id":1,"cmd":"uia-act","pattern":"tap"}', T, causes), [down]);
  assert.deepEqual(expectedInputs('{"id":1,"cmd":"uia-act","pattern":"SetFocus"}', T, causes), []);
});

test('the watcher compiles and its line has the time of this clock', { skip: process.platform !== 'win32' }, () => {
  const file = fileURLToPath(new URL('watch-input.ps1', import.meta.url));
  const before = Date.now();
  const text = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, 'sample'], { encoding: 'utf8' }).trim();
  const input = parseInput(text);
  assert.deepEqual({ ...input, at: 0 }, { marked: true, kind: 'key down', key: 18, at: 0 });
  assert.ok(input.at >= before - 5 && input.at <= Date.now() + 5, `${before} ${text}`);
});

test('the runner log names each request to the probe, and no other process', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'runner-log-'));
  try {
    // Node under the probe's name stands in for the probe.
    const probe = join(dir, 'bakenative-win-probe.exe');
    try {
      linkSync(process.execPath, probe);
    } catch {
      copyFileSync(process.execPath, probe);
    }
    const script = `import { spawn } from 'node:child_process';
      for (const [file, cmd] of [[${JSON.stringify(probe)}, 'uia-act'], [process.execPath, 'other']]) {
        const child = spawn(file, ['-e', 'process.stdin.pipe(process.stdout)'], { stdio: ['pipe', 'pipe', 'inherit'] });
        child.stdout.pipe(process.stdout);
        child.stdin.write(JSON.stringify({ id: 1, cmd, pattern: 'tap' }) + '\\n');
        child.stdin.end();
        await new Promise((done) => child.on('close', done));
      }`;
    const log = join(dir, 'log.jsonl');
    const before = Date.now();
    const echoed = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, RUNNER_LOG: log, NODE_OPTIONS: `--import=${new URL('runner-log.mjs', import.meta.url)}` },
    });
    assert.equal(echoed.trim().split('\n').length, 2, 'both requests still arrive');
    const [entry, ...rest] = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(rest, []);
    assert.deepEqual({ ...entry, at: 0 }, { at: 0, cmd: 'uia-act', pattern: 'tap', inputs: [] });
    assert.ok(entry.at >= before && entry.at <= Date.now());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
