// XCTest times individual cases. The outer deadline also covers a wedged simulator or test daemon.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [device, result, ...options] = process.argv.slice(2); // options: more xcodebuild arguments
const dir = join(process.env.RUNNER_TEMP, 'apple-host-diagnostics');
mkdirSync(dir, { recursive: true });

// iOS 26.5 baseline: 370 cases, slowest 0.659 s. Request 4.55x that time.
// XCTest rounds sub-minute allowances up to one minute.
const allowance = '3';
const test = spawn(
  'xcodebuild',
  [
    'test',
    '-scheme',
    'BakeNativeKitTests',
    '-destination',
    `platform=iOS Simulator,id=${device}`,
    '-resultBundlePath',
    result,
    '-test-timeouts-enabled',
    'YES',
    '-default-test-execution-time-allowance',
    allowance,
    '-maximum-test-execution-time-allowance',
    allowance,
    ...options,
  ],
  { stdio: 'inherit', detached: true },
);

// Diagnostics must finish even if a tool talks to the same stuck daemon.
function capture(command: string, args: string[], file?: string) {
  const fd = file && openSync(file, 'w');
  const run = spawnSync(command, args, {
    stdio: ['ignore', fd ?? 'inherit', 'inherit'],
    timeout: 30_000,
    killSignal: 'SIGKILL',
  });
  if (file) closeSync(fd);
  if (run.status !== 0) console.warn(`${command} ${args.join(' ')} failed: ${run.error ?? run.signal ?? run.status}`);
  return run.status === 0;
}

function stacks() {
  const { stdout } = spawnSync('ps', ['-axco', 'pid=,comm='], { encoding: 'utf8', timeout: 5000 });
  const targets = (stdout ?? '').split('\n').filter((line) => /\s(xctest|BakeNativeKitTests|xcodebuild)$/.test(line));
  writeFileSync(join(dir, 'processes.txt'), targets.join('\n'));
  for (const line of targets) {
    console.error('Sampling', line);
    const pid = line.trim().split(/\s/)[0];
    capture('sample', [pid, '2', '-file', join(dir, `sample-${pid}.txt`)]);
    capture('spindump', [pid, '2', '-onlyTarget', '-o', join(dir, `spindump-${pid}.txt`)]);
  }
}

function signalGroup(signal: NodeJS.Signals) {
  try {
    process.kill(-test.pid, signal);
  } catch (error) {
    // Xcode may have exited while sample was running.
    if (error.code !== 'ESRCH') throw error;
  }
}

let timedOut = false;
const watchdog = setTimeout(() => {
  timedOut = true;
  console.error('::error::Apple host tests exceeded 20 minutes. Sampling before stopping xcodebuild.');
  try {
    stacks();
  } finally {
    // Interrupt only our process group. Give Xcode a chance to finalize the result bundle.
    signalGroup('SIGINT');
    setTimeout(() => signalGroup('SIGKILL'), 10_000).unref();
  }
}, 20 * 60_000);

const [code] = await once(test, 'exit');
clearTimeout(watchdog);
if (timedOut || code !== 0) {
  process.exitCode = timedOut ? 124 : (code ?? 1);
  if (!timedOut) stacks();
  const log = join(dir, 'simulator.log');
  for (const target of [device, 'booted']) {
    if (capture('xcrun', ['simctl', 'spawn', target, 'log', 'show', '--last', '5m', '--style', 'compact'], log)) break;
  }
  capture('tail', ['-n', '100', log]);
  const tests = join(dir, 'tests.json');
  if (
    existsSync(result) &&
    capture('xcrun', ['xcresulttool', 'get', 'test-results', 'tests', '--path', result], tests)
  ) {
    capture('jq', [
      '-r',
      `.. | objects |
      if .nodeType == "Test Case" and (.result | test("fail|timed? ?out"; "i")) then
        "\\(.nodeIdentifier // .name): \\(.result)"
      elif .nodeType == "Failure Message" then .name else empty end`,
      tests,
    ]);
  }
}
