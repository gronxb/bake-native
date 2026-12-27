// Private, single-use measurement driver. The coordinator's wrapper owns the lease, lock and cleanup of Simlock.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { assessment, controlPasses, plantCalibration } from './compare.mjs';
import { assignMarks, checkBaseline, checkWork, excess, MarkedRun, read, recordShort, ShortLaunch } from './sample.mjs';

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
  if (cancelled || Date.now() >= deadline || readFileSync(env.BENCH_LOCK, 'utf8') !== env.BENCH_KEY) {
    throw new MarkedRun('time, lock or stop signal');
  }
};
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
  for (const name of ['run.mjs', 'sample.mjs', 'compare.mjs', 'protocol.txt', 'seal.py']) files[name] = join(import.meta.dirname, name);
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

async function launch(side) {
  guard();
  started = true;
  const id = pkg(side);
  try {
    const result = shell('am', 'start', '-W', '-S', '-n', id + '/com.bakenative.examples.brownfield.CatalogActivity',
      '--es', 'open', 'react/scroll-bench');
    if (!/^Status: ok\s*$/m.test(result)) throw new Error('launch');
    const pid = shell('pidof', '-s', id);
    if (!/^\d+$/.test(pid)) throw new Error('no process');
    const until = Date.now() + 60000;
    do {
      guard();
      const log = adb('logcat', '-d', '--pid=' + pid, '-v', 'raw', '-s', 'ScrollBench:*', 'AndroidRuntime:E');
      if (/^FAILED|^BENCH done|FATAL EXCEPTION/m.test(log)) return log;
      await sleep(500);
    } while (Date.now() < until);
    throw new Error('launch timeout');
  } finally {
    shell('am', 'force-stop', id);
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
      const log = await launch(side);
      writeFileSync(part([name, index, side, attempt].join('-') + '.log'), log + '\n', { flag: 'wx' });
      try {
        const sample = read(log, side);
        if (!sample) throw new Error('incomplete log');
        checkWork(log, sample);
        return sample;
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
    inProgress = false;
  } finally {
    if (inProgress) look(false, true);
  }
  const marks = JSON.parse(command(process.execPath, [env.BESIDE, 'marks', state, '40']));
  save(part(name + '-marks.json'), marks);
  verifyDevice();
  return assignMarks(pairs, marks);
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
  if (excess(short)) throw new MarkedRun('excess short head launches');
  const report = assessment(control, head);
  if (report.disagreement) throw new MarkedRun('verdict changes without marked pairs');
  const sensitivity = assessment(control, plant).rows;
  save(file('result.json'), { report, calibration, sensitivity: { frame: sensitivity.frame, 'main thread': sensitivity['main thread'] } });
  return report.decision;
}

let answer, cleanupFailed = false;
try {
  answer = await run();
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
    const files = readdirSync(out, { recursive: true }).filter((name) => statSync(file(name)).isFile());
    const hashes = Object.fromEntries(files.sort().map((name) => [name, hash(file(name))]));
    save(file('hashes.json'), hashes);
  }
}
if (cleanupFailed) answer = 'stop: verify cleanup before handoff';
console.log(stage, answer);
process.exitCode = cleanupFailed ? 3 : answer === 'not started' ? 78 : answer === 'pass' ? 0 : answer === 'over' ? 1 : 2;
