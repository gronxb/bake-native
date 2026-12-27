// Private, single-use measurement driver. The coordinator's wrapper owns the lease, lock and cleanup of Simlock.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setImmediate as yieldToSignals, setTimeout as sleep } from 'node:timers/promises';
import { assessment, controlPasses, coverage, decidingCovered, plantCalibration } from './compare.mjs';
import { assignMarks, attemptLog, checkBaseline, checkWork, excess, MarkedRun, read, readCounters, recordShort, ShortLaunch } from './sample.mjs';

process.umask(0o077);
const env = process.env;
const arms = ['base', 'control', 'plant', 'head'];
const folder = resolve(process.argv[2] || '.');
const out = join(folder, 'observations');
const apk = (arm) => join(folder, arm + '.apk');
const file = (key) => join(out, key);
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const pkg = (side) => 'com.bakenative.examples.brownfield.' + side;
const installed = new Set();
const short = [];
const deadline = Number(env.LEASE_STARTED_MS) + 80 * 60_000;
let cancelled = false;
let ownsOutput = false;
let started = false;
let stage = 'preflight';
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { cancelled = true; });

function command(bin, args, timeout = 30000, options = {}) {
  return execFileSync(bin, args, { timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
}
const adb = (...args) => command('adb', args);
const shell = (...args) => adb('shell', ...args);
const guard = () => {
  if (cancelled || existsSync(join(folder, 'CANCEL')) || Date.now() >= deadline ||
      readFileSync(env.BENCH_LOCK, 'utf8') !== env.BENCH_KEY) {
    throw new MarkedRun('time, lock or stop signal');
  }
};
async function boundary() {
  // A signal delivered during a synchronous sampler or ADB command runs on the next event-loop turn.
  await yieldToSignals();
  guard();
}
function verifyDevice() {
  guard();
  const local = { ...env };
  delete local.SIMLOCK_URL;
  delete local.SIMLOCK_TOKEN;
  const list = (key) => JSON.parse(command('simlock', ['list', '--' + key], 15000, { env: local }));
  const leases = list('leases').filter((x) => x.id === env.LEASE_ID);
  const devices = list('devices').filter((x) => x.id === leases[0]?.deviceId);
  const d = devices[0];
  const names = [d?.address, d?.driverData?.serial].filter(Boolean);
  if (leases.length !== 1 || devices.length !== 1 || d.physical !== false || !names.length ||
      names.some((s) => s !== env.ANDROID_SERIAL)) throw new Error('wrong local worker');
  if (shell('getprop', 'ro.kernel.qemu') !== '1' || shell('getprop', 'ro.build.version.sdk') !== '34' ||
      shell('getprop', 'ro.product.cpu.abi') !== 'arm64-v8a') throw new Error('wrong device');
  const scales = shell('dumpsys', 'window', 'windows').split('\n').find((s) => s.includes('Animation settings:'))?.trim();
  if (scales !== 'Animation settings: disabled=false window=1.0 transition=1.0 animator=1.0') throw new Error('scales');
  appendFileSync(file('device.txt'), stage + ' API 34 arm64-v8a ' + scales + '\n');
}
function machine(start, log) {
  command('python3', ['-I', env.MACHINE, start ? 'start' : log, start ? '38200' : '31001'],
    start ? Math.max(1, Math.min(610000, deadline - Date.now())) : 10000);
}
function prepare() {
  if (process.version !== 'v24.22.1' || !process.argv[2] || !Number.isSafeInteger(deadline) ||
      Number(env.LEASE_STARTED_MS) > Date.now() || !/^emulator-\d+$/.test(env.ANDROID_SERIAL) ||
      !/^tcp:127\.0\.0\.1:\d+$/.test(env.ADB_SERVER_SOCKET) ||
      !['BENCH_KEY', 'BENCH_LOCK', 'LEASE_ID', 'LANES', 'BESIDE', 'MACHINE', 'APPROVED_SEAL'].every((k) => env[k])) {
    throw new Error('missing verified session');
  }
  const seal = join(folder, 'sealed.json');
  if (hash(seal) !== env.APPROVED_SEAL) throw new Error('unapproved input');
  const manifest = JSON.parse(readFileSync(seal, 'utf8'));
  const beside = dirname(env.BESIDE);
  const files = {
    ...Object.fromEntries(arms.map((side) => [side, apk(side)])),
    'beside.mjs': env.BESIDE, 'host-processes.mjs': join(beside, 'host-processes.mjs'),
    'host-processes.txt': join(beside, 'host-processes.txt'), 'machine.py': env.MACHINE, 'lanes.txt': env.LANES,
  };
  for (const name of ['run.mjs', 'sample.mjs', 'compare.mjs', 'protocol.txt', 'seal.py', 'supervise.py']) files[name] = join(import.meta.dirname, name);
  for (const [name, path] of Object.entries(files)) {
    if (hash(path) !== manifest.hashes[name]) throw new Error('input mismatch');
  }
  mkdirSync(out);
  ownsOutput = true;
  save(file('inputs.json'), { ...manifest, seal: env.APPROVED_SEAL });
  verifyDevice();
  machine(true);
  for (const arm of arms) {
    guard();
    const id = pkg(arm);
    if (shell('pm', 'list', 'packages', id).split('\n').includes('package:' + id)) throw new Error('existing package');
    installed.add(id);
    if (!adb('install', '-t', apk(arm)).includes('Success')) throw new Error('install failed');
    const path = shell('pm', 'path', id).replace(/^package:/, '');
    if (!/^\/data\/app\/[a-zA-Z0-9~+_=/.-]+\/base\.apk$/.test(path) ||
        shell('sha256sum', path).split(/\s+/)[0] !== manifest.hashes[arm]) throw new Error('installed digest');
    if (!shell('cmd', 'package', 'compile', '-m', 'speed', '-f', id).includes('Success')) throw new Error('compile');
  }
}

// Every attempt has a distinct directory. Persist before stopping the process, including on interruption.
async function launch(side, dir) {
  await boundary();
  const token = randomBytes(16).toString('hex');
  const id = pkg(side);
  const path = (name) => join(dir, name);
  mkdirSync(dir);
  save(path('start.json'), { token, id, side, start: Date.now() });
  started = true;
  let pid, last = '', complete = false;
  const capture = () => {
    const raw = adb('logcat', '-d', '--pid=' + pid, '-v', 'raw', '-s', 'ScrollBench:*', 'AndroidRuntime:E');
    const filtered = raw.split('\n').filter((line) => line.startsWith(token + ' ') || line.includes('FATAL EXCEPTION')).join('\n');
    if (filtered !== last) {
      writeFileSync(path('partial.log'), filtered + '\n');
      last = filtered;
    }
    return attemptLog(raw, token, id);
  };
  try {
    const result = shell('am', 'start', '-W', '-S', '-n', id + '/com.bakenative.examples.brownfield.CatalogActivity',
      '--es', 'open', 'react/scroll-bench', '--es', 'ScrollBenchAttempt', token);
    writeFileSync(path('start.log'), result, { flag: 'wx' });
    if (!/^Status: ok\s*$/m.test(result)) throw new Error('launch');
    pid = shell('pidof', '-s', id);
    if (!/^\d+$/.test(pid)) throw new Error('no process');
    save(path('process.json'), { pid });
    const until = Date.now() + 60000;
    do {
      guard();
      const log = capture();
      if (/^FAILED|^BENCH done/m.test(log)) {
        writeFileSync(path('complete.log'), log + '\n', { flag: 'wx' });
        if (shell('pidof', '-s', id) !== pid) throw new Error('process changed');
        await boundary();
        complete = true;
        return { log, token, digest: hash(path('complete.log')) };
      }
      await sleep(500);
    } while (Date.now() < until);
    throw new Error('launch timeout');
  } finally {
    try {
      if (!complete && /^\d+$/.test(pid)) {
        try { capture(); } catch { /* keep the original failure and previous partial output */ }
        try {
          const crash = adb('logcat', '-d', '-b', 'crash', '--pid=' + pid, '-v', 'raw');
          writeFileSync(path('crash.log'), crash, { flag: 'wx' });
        } catch { /* the device may be gone */ }
      }
    } finally {
      shell('am', 'force-stop', id);
      save(path('end.json'), { complete, end: Date.now() });
    }
  }
}

async function block(name) {
  stage = name;
  verifyDevice();
  mkdirSync(file(name));
  const part = (key) => join(file(name), key);
  const state = part(name + '-beside.json');
  const logPath = part('machine.log');
  const pairs = [];
  const look = (inside = false, final = false) => {
    const limit = final ? 15000 : Math.min(610000, deadline - Date.now());
    if (limit <= 0) throw new MarkedRun('time');
    const report = command(process.execPath, [env.BESIDE, 'look', state, env.LANES, ...(inside ? ['inside'] : [])], limit);
    if (!report) throw new MarkedRun('missing machine report');
    writeFileSync(part(name + '-beside.txt'), report + '\n');
  };
  const measure = async (index, side) => {
    for (let attempt = 1; ; attempt++) {
      const key = [index, side, attempt].join('-');
      const { log, token, digest } = await launch(side, part(key));
      try {
        const hits = readCounters(log, side);
        if (!hits) throw new Error('incomplete log');
        return { side, key, token, digest, hits };
      } catch (error) {
        if (!(error instanceof ShortLaunch)) throw error;
        recordShort(short, name, index, side);
      }
    }
  };
  if (existsSync(state)) throw new Error('existing state');
  let inProgress = false;
  try {
    guard();
    machine(false, logPath);
    look();
    inProgress = true;
    machine(false, logPath);
    checkBaseline(readFileSync(logPath, 'utf8'));
    for (let index = 1; index <= 40; index++) {
      const order = index % 2 ? ['base', name] : [name, 'base'];
      const a = await measure(index, order[0]);
      look(true);
      const b = await measure(index, order[1]);
      machine(false, logPath);
      look();
      const pair = { index, order, base: index % 2 ? a : b, other: index % 2 ? b : a };
      pairs.push(pair);
      appendFileSync(part(name + '.jsonl'), JSON.stringify(pair) + '\n');
    }
    await boundary();
    inProgress = false;
  } finally {
    if (inProgress) look(false, true);
  }
  const marks = JSON.parse(command(process.execPath, [env.BESIDE, 'marks', state, '40']));
  save(part(name + '-marks.json'), marks);
  verifyDevice();
  await boundary();
  const marked = assignMarks(pairs, marks);
  const counts = coverage(marked);
  save(part('coverage.json'), counts);
  if (!decidingCovered(counts)) throw new MarkedRun('missing frame or CPU coverage');
  if (name === 'head' && excess(short)) throw new MarkedRun('excess short head launches');
  const used = new Set();
  function decode(entry, index, side) {
    if (entry.side !== side || !entry.key.startsWith(index + '-' + side + '-') || used.has(entry.token)) {
      throw new Error('attempt mismatch');
    }
    used.add(entry.token);
    const path = part(entry.key + '/complete.log');
    if (hash(path) !== entry.digest) throw new Error('attempt changed');
    const log = readFileSync(path, 'utf8').trimEnd();
    const result = read(log, side);
    checkWork(log, result);
    return result;
  }
  return marked.map((p) => ({
    index: p.index, marked: p.marked,
    base: decode(p.base, p.index, 'base'), other: decode(p.other, p.index, name),
  }));
}

async function run() {
  prepare();
  const control = await block('control');
  if (!controlPasses(control)) throw new MarkedRun('unstable or uncovered control');
  const plant = await block('plant');
  const calibration = plantCalibration(plant);
  if (!calibration.passes) {
    save(file('calibration.json'), calibration);
    throw new MarkedRun('plant share below 6% or interval not wholly above 3%');
  }
  const head = await block('head');
  const report = assessment(control, head);
  if (report.disagreement) throw new MarkedRun('verdict changes without marked pairs');
  const sensitivity = assessment(control, plant).rows;
  await boundary();
  return { report, calibration, sensitivity: { frame: sensitivity.frame, 'main thread': sensitivity['main thread'] } };
}

let answer, result, cleanupFailed = false;
try {
  result = await run();
  answer = result.report.decision;
} catch (error) {
  answer = !started ? 'not started' : error instanceof MarkedRun ? 'cannot answer' : 'stopped';
  if (ownsOutput) save(file('stop.json'), {
    stage, answer, reason: error instanceof MarkedRun ? error.message : 'failed precondition or command',
  });
} finally {
  for (const id of installed) {
    try {
      if (!adb('uninstall', id).includes('Success') ||
          shell('pm', 'list', 'packages', id).split('\n').includes('package:' + id)) cleanupFailed = true;
    } catch { cleanupFailed = true; }
  }
  if (ownsOutput) {
    save(file('short.json'), short);
    if (result && !cleanupFailed) {
      try {
        await boundary();
        save(file('result.json'), result);
      } catch {
        answer = 'cannot answer';
        save(file('stop.json'), { stage, answer, reason: 'cancelled or unable to save after cleanup' });
      }
    }
    const files = readdirSync(out, { recursive: true }).filter((name) => statSync(file(name)).isFile());
    const hashes = Object.fromEntries(files.sort().map((name) => [name, hash(file(name))]));
    save(file('hashes.json'), hashes);
  }
}
if (cleanupFailed) answer = 'stop: verify cleanup before handoff';
console.log(stage, answer);
process.exitCode = cleanupFailed ? 3 : answer === 'not started' ? 78 : answer === 'pass' ? 0 : answer === 'over' ? 1 : 2;
