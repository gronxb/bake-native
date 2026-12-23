// The #638 bench on a device: old.hbc, new.hbc, pair.hbc and old.hbc again in one build of the native host.
//   node benchmarks/commit-638/run.mjs prepare ios|android DEVICE [ABI]   builds the host, once
//   node benchmarks/commit-638/run.mjs run ios|android DEVICE             40 rounds; one process for each value
// DEVICE is a simulator id or an adb serial. Results: benchmarks/commit-638/results-<platform>.{txt,json}
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join, resolve } from 'node:path';

const ROUNDS = 40;
const LIMIT = 3;
const HASHES = {
  old: '2bd1ebc55d6aca9029b6ea57b480c10f84b605432f521d370eb08d27e05192dd',
  new: 'e22c19b7a115f4079e7e0a71db2f97e8b33f6e6faa32f11260284c4c259294e5',
  pair: '7b8c8c35365aa9061fd1ae6d3376f75c18adda0cd9986bab8327e14e8b568296',
};
const names = ['old', 'new', 'pair', 'again'];
const fileOf = (name) => (name === 'again' ? 'old' : name);
const ROWS = ['commit', 'text', 'press-commit', 'press', 'scroll', 'input'];
const VERDICT = ['commit', 'text', 'press-commit'];
const [action, platform, device, abi = 'arm64-v8a'] = process.argv.slice(2);
if (!['prepare', 'run'].includes(action) || !['ios', 'android'].includes(platform) || !device)
  throw new Error('usage: run.mjs prepare|run ios|android DEVICE [ABI]');
const here = import.meta.dirname;
const repo = resolve(here, '../..');
const sh = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20, ...options });
const adb = (...args) => sh(process.env.ADB ?? 'adb', ['-s', device, ...args]);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Optimized, but in the Debug configuration: the test target needs its members.
const xcode = (verb, env) =>
  sh(
    'xcodebuild',
    [
      verb,
      '-scheme',
      'BakeNativeKitTests',
      '-destination',
      'platform=iOS Simulator,id=' + device,
      '-derivedDataPath',
      join(here, 'derived'),
      ...(verb === 'test-without-building'
        ? ['-only-testing:BakeNativeKitTests/CommitShareTests']
        : ['SWIFT_OPTIMIZATION_LEVEL=-O', 'SWIFT_COMPILATION_MODE=wholemodule', 'GCC_OPTIMIZATION_LEVEL=3']),
    ],
    { env: { ...process.env, ...env } },
  );
const APP = 'com.bakenative.demo';
const remote = (side) => '/data/local/tmp/commit-638-' + side + '.hbc';

function prepare() {
  if (platform === 'ios') return void xcode('build-for-testing');
  const gradle = join(repo, 'native/android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  sh(gradle, ['-p', 'native/android', ':bakenative-demo:assembleRelease', '-Pbakenative.abis=' + abi], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  adb('install', '-r', 'native/android/bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk');
}

/** The report of one new process that runs the bundle of `side`. */
async function measure(side) {
  let output = '';
  if (platform === 'ios') {
    output = xcode('test-without-building', { TEST_RUNNER_COMMIT_638: join(here, side + '.hbc') });
  } else {
    adb('shell', 'am force-stop ' + APP);
    adb('logcat', '-c');
    adb('shell', 'am start -n ' + APP + '/.BenchActivity --ez pss false --es bundle ' + remote(side));
    for (let i = 0; i < 120 && !/BENCH638/.test(output); i++) {
      await sleep(500);
      output = adb('logcat', '-d', '-v', 'raw');
    }
    adb('shell', 'am force-stop ' + APP);
  }
  const found = /BENCH638 (\{.*\})/.exec(output);
  if (!found) throw new Error('no result of ' + side + ':\n' + output.slice(-3000));
  return JSON.parse(found[1]);
}
const load = () => {
  const host = 'host ' + ((loadavg()[0] / cpus().length) * 100).toFixed(0) + ' %';
  return platform === 'ios' ? host : host + ', device ' + adb('shell', 'cat /proc/loadavg').split(' ')[0];
};

const middle = (values) => {
  const v = [...values].sort((a, b) => a - b);
  return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2;
};
/** The median and its 95 % range: the 14th and the 27th of 40 sorted differences (sign test). */
function range(values) {
  const n = values.length;
  let term = 0.5 ** n;
  let below = 0;
  let k = 0;
  while (below + term <= 0.025) {
    below += term;
    term *= (n - k) / (k + 1);
    k++;
  }
  const v = [...values].sort((a, b) => a - b);
  return { median: middle(v), low: v[Math.max(k - 1, 0)], high: v[Math.min(n - k, n - 1)] };
}
const text = ({ median, low, high }, digits) =>
  `${median.toFixed(digits)} [${low.toFixed(digits)} to ${high.toFixed(digits)}]`;

async function run() {
  const file = join(here, 'results-' + platform);
  const say = (line) => {
    console.log(line);
    appendFileSync(file + '.txt', line + '\n');
  };
  writeFileSync(file + '.txt', '', { flag: 'wx' });
  for (const side of Object.keys(HASHES)) {
    const hash = createHash('sha256')
      .update(readFileSync(join(here, side + '.hbc')))
      .digest('hex');
    if (hash !== HASHES[side]) throw new Error(side + '.hbc is ' + hash);
    if (platform === 'android') {
      adb('push', join(here, side + '.hbc'), remote(side));
      adb('shell', 'chmod 644 ' + remote(side));
    }
    say(side + ' ' + hash);
  }
  const rounds = [];
  for (let r = 0; r < ROUNDS; r++) {
    const round = {};
    // Each side takes each place equally often.
    for (let k = 0; k < names.length; k++) {
      const name = names[(k + r) % names.length];
      round[name] = { ...(await measure(fileOf(name))), load: load() };
      const { commit } = round[name];
      say(
        `${r + 1} ${name} commit ${commit.median.toFixed(2)} [${commit.low.toFixed(2)} to ${commit.high.toFixed(2)}] µs, load ${round[name].load}`,
      );
    }
    for (const name of names)
      for (const row of ROWS)
        if (round[name][row].heard !== round.old[row].heard) throw new Error('other work in ' + name + ' ' + row);
    rounds.push(round);
    writeFileSync(file + '.json', JSON.stringify(rounds));
  }
  say('µs for one operation, median of the paired differences and its 95 % range');
  for (const row of ROWS) {
    const value = (round, name) => round[name][row].median;
    const old = (round) => (value(round, 'old') + value(round, 'again')) / 2;
    const all = (name) => middle(rounds.map((round) => value(round, name))).toFixed(3);
    const control = range(rounds.map((round) => (value(round, 'again') / value(round, 'old') - 1) * 100));
    say(`${row}: old ${middle(rounds.map(old)).toFixed(3)} µs | old/old % ${text(control, 2)}`);
    for (const name of ['new', 'pair']) {
      const change = range(rounds.map((round) => (value(round, name) / old(round) - 1) * 100));
      const cost = range(rounds.map((round) => value(round, name) - old(round)));
      let verdict = 'no limit';
      if (VERDICT.includes(row)) {
        if (Math.max(-control.low, control.high) > LIMIT) verdict = 'cannot answer: the control is too wide';
        else if (change.high <= LIMIT) verdict = 'within the limit';
        else verdict = change.low > LIMIT ? 'over the limit' : 'cannot answer: the range holds the limit';
      }
      say(
        `  ${name} ${all(name)} µs | ${name}/old % ${text(change, 2)} | ${name} - old µs ${text(cost, 3)} | ${verdict}`,
      );
    }
  }
}
if (action === 'prepare') prepare();
else await run();
