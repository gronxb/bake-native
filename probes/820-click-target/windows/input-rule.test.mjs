// node --test probes/820-click-target/windows/input-rule.test.mjs   (opens no window and sends no input)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, linkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { quietMinute } from './load.mjs';
import { INVOKE_KEY, createGuard, createHosts, createInvokes, parseInput } from './input-rule.mjs';

const T = 1_790_000_000_000;
const KEY = { key: 18, scan: 56 };
const line = (kind, at, { key, scan } = KEY) => `program ${kind},${key},${scan},16,${at},0`;
const down = (at, key) => line('key down', at, key);
const up = (at, key) => line('key up', at, key);

/** Feeds `inputs` to a guard that knows the Invoke calls at `invokes`; returns why it stopped. */
function run(invokes, inputs, options = {}) {
  const stops = [];
  const guard = createGuard({ readInvokes: () => invokes, stop: (why) => stops.push(why), key: KEY, later: (f) => f(), ...options });
  for (const input of inputs) typeof input === 'number' ? guard.idle(input) : guard.input(input);
  return stops;
}

test('the key of an Invoke passes, once for each call', () => {
  assert.deepEqual(run([T], [down(T), up(T + 500)]), []);
  assert.deepEqual(run([T, T + 60], [down(T + 5), up(T + 6), down(T + 65), up(T + 66)]), []);
});

for (const [what, invokes, inputs] of [
  ['no Invoke at all', [], [down(T)]],
  ['no Invoke before it', [T], [down(T - 1)]],
  ['too late', [T], [down(T + 501)]],
  ['a release too late', [T], [down(T), up(T + 501)]],
  ['a second press of the key', [T], [down(T), down(T + 1)]],
  ['a second press for the same Invoke, still in time', [T], [down(T + 60), up(T + 66), down(T + 400)]],
  ['a second press and release', [T], [down(T), up(T + 1), down(T + 2)]],
  ['a second release', [T], [down(T), up(T + 1), up(T + 2)]],
  ['a release without a press', [T], [up(T)]],
  ['another key', [T], [down(T, { key: 17, scan: 29 })]],
  ['another key after the right one', [T], [down(T), up(T + 1), down(T + 2, { key: 65, scan: 30 })]],
  ['the same key with another scan code', [T], [down(T, { key: 18, scan: 0 })]],
  ['a mouse input of a program', [T], [line('mouse', T)]],
  ['a real keyboard at the same time', [T], ['device key']],
  ['a real mouse at the same time', [T], ['device mouse']],
  ['a line nobody knows', [T], ['program key down,18']],
  ['a failed watcher', [T], ['ERROR no hook']],
]) {
  test(`stops the run: ${what}`, () => assert.equal(run(invokes, inputs).length, 1));
}

test('the measured lines pass after their Invoke, and stop the run without it', () => {
  const at = 1798063012157;
  const lines = ['program key down,185,0,16,1798063012217,0', 'program key up,185,0,144,1798063012223,0'];
  assert.deepEqual(run([at], lines, { key: INVOKE_KEY }), []);
  assert.equal(run([], lines, { key: INVOKE_KEY }).length, 1);
  assert.equal(run([at], ['program key down,18,56,16,1798063012217,0'], { key: INVOKE_KEY }).length, 1);
});

test('stops the run: any input while the key is not measured', () => {
  assert.equal(run([T], [down(T)], { key: null }).length, 1);
});

test('a marked input without an Invoke ends a real process', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const ended = new Promise((done) => child.on('exit', done));
  run([], [down(T)], { stop: () => execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)]) });
  await ended;
});

test('the idle time finds an input that the hook missed', () => {
  const now = () => T + 200;
  assert.equal(run([T], [400_000, 400_200, 150], { now }).length, 1);
  assert.deepEqual(run([T], [400_000, down(T + 50), 150], { now }), []);
});

// watch-input.ps1 writes `device key` for any key without Windows' mark, also for key 185.
test('stops the run: a key without the mark right after a Value call', () => {
  const stops = [];
  const value = createInvokes().isInvoke(JSON.stringify({ cmd: 'uia-act', pattern: 'Value', rid: [1] }));
  const guard = createGuard({ readInvokes: () => (value ? [T] : []), stop: (why) => stops.push(why) });
  guard.input(`program key down,185,0,16,${T + 65},0`);
  assert.deepEqual(stops, []);
  guard.input('device key');
  assert.deepEqual(stops, ['not marked as sent by a program: device key']);
});

test('stops the run: a watcher that ended', () => {
  const stops = [];
  createGuard({ readInvokes: () => [], stop: (why) => stops.push(why) }).blind('watch-input.ps1');
  assert.equal(stops.length, 1);
});

test('a host of our run passes, any other one stops it once', () => {
  const stops = [];
  const guard = createGuard({ readInvokes: () => [], stop: (why) => stops.push(why) });
  const hosts = createHosts((host) => guard.host(host, 50));
  hosts.line('host 7 bakenative-app 60,50,4');
  hosts.line('host 8 bakenative-win-probe 50,4');
  hosts.line('ready');
  assert.deepEqual(stops, []);
  assert.deepEqual(hosts.others(50), []);
  assert.equal(hosts.others().length, 2, 'before a run nothing is ours');
  hosts.line('host 9 bakenative-parity5 500,4');
  hosts.line('host 10 bakenative-app ');
  assert.deepEqual(stops, ['another host started: bakenative-parity5 (process 9)']);
  assert.equal(hosts.others(50).length, 2);
  hosts.line('gone 9');
  hosts.line('gone 10');
  assert.deepEqual(hosts.others(50), []);
});

test('hosts.ps1 sees a second process of that name start and end', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'second-host-'));
  const reader = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('hosts.ps1', import.meta.url))]);
  try {
    // Node under the name of a host: it opens no window.
    const file = join(dir, 'bakenative-second.exe');
    copyFileSync(process.execPath, file);
    const lines = [];
    const seen = [];
    const hosts = createHosts((host) => seen.push(host));
    createInterface({ input: reader.stdout }).on('line', (text) => (lines.push(text), hosts.line(text)));
    const until = async (what, done) => {
      for (let i = 0; i < 200 && !done(); i++) await new Promise((next) => setTimeout(next, 100));
      assert.ok(done(), `${what}: ${lines.join(' | ')}`);
    };
    await until('ready', () => lines.includes('ready'));
    const second = spawn(file, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const mine = () => seen.find((host) => host.name === `bakenative-second (process ${second.pid})`);
    await until('start', mine);
    assert.ok(mine().parents.includes(process.pid));
    second.kill();
    await until('end', () => lines.includes(`gone ${second.pid}`));
    // Ten that end after 200 ms: none is missed, and each still has its parents.
    for (let i = 0; i < 10; i++) {
      const short = spawn(file, ['-e', 'setTimeout(() => {}, 200)'], { stdio: 'ignore' });
      await until('short end', () => lines.includes(`gone ${short.pid}`));
      const host = seen.find(({ name }) => name === `bakenative-second (process ${short.pid})`);
      assert.ok(host.parents.includes(process.pid), lines.at(-2));
    }
  } finally {
    reader.kill();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('which requests make Windows send its key: Invoke, Value, and a tap on a node that offers Invoke', () => {
  const invokes = createInvokes();
  invokes.reply(JSON.stringify({ id: 1, ok: true, root: { rid: [1], children: [{ rid: [1, 2], patterns: ['Invoke'] }, { rid: [1, 3], patterns: ['Toggle'] }] } }));
  const asks = (request) => invokes.isInvoke(JSON.stringify(request));
  assert.equal(asks({ cmd: 'uia-act', pattern: 'tap', rid: [1, 2] }), true);
  assert.equal(asks({ cmd: 'uia-act', pattern: 'tap', rid: [1, 3] }), false);
  assert.equal(asks({ cmd: 'uia-act', pattern: 'Value', rid: [1, 3] }), true);
  assert.equal(asks({ cmd: 'uia-act', pattern: 'Toggle', rid: [1, 3] }), false);
  assert.equal(asks({ cmd: 'text', text: 'Value' }), false);
  assert.equal(asks({ cmd: 'uia-act', pattern: 'tap', rid: [9] }), false);
  assert.equal(asks({ cmd: 'uia-act', pattern: 'Invoke' }), true);
  assert.equal(asks({ cmd: 'uia-act', pattern: 'SetFocus', rid: [1, 2] }), false);
  assert.equal(asks({ cmd: 'uia-tree', rid: [1, 2] }), false);
});

test('a window waits for a quiet minute', async () => {
  // Each step is 5 s: busy for the first 60 s, then at 10 percent.
  const loads = (percents) => {
    const now = { idle: 0, all: 0 };
    return () => {
      const percent = percents.length > 1 ? percents.shift() : percents[0];
      now.all += 100;
      now.idle += 100 - percent;
      return { ...now };
    };
  };
  let waits = 0;
  const wait = async () => void waits++;
  assert.deepEqual(await quietMinute({ sample: loads([10]), wait }), { quiet: true, percent: 10 });
  assert.equal(waits, 12, 'never before one full minute');
  waits = 0;
  assert.equal((await quietMinute({ sample: loads([...Array(13).fill(90), 10]), wait })).quiet, true);
  assert.ok(waits > 12, 'a busy minute is waited out');
  assert.deepEqual(await quietMinute({ sample: loads([90]), wait, minutes: 2 }), { quiet: false, percent: 90 });
});

test('the watcher compiles and its line has the time of this clock', { skip: process.platform !== 'win32' }, () => {
  const file = fileURLToPath(new URL('watch-input.ps1', import.meta.url));
  const before = Date.now();
  const text = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, 'sample'], { encoding: 'utf8' }).trim();
  const input = parseInput(text);
  assert.deepEqual({ ...input, at: 0 }, { marked: true, kind: 'key down', key: 18, scan: 56, at: 0 });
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
        child.stdin.write(JSON.stringify({ id: 1, cmd, pattern: 'Invoke' }) + '\\n');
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
    assert.deepEqual({ ...entry, at: 0 }, { at: 0, cmd: 'uia-act', pattern: 'Invoke', invoke: true });
    assert.ok(entry.at >= before && entry.at <= Date.now());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
