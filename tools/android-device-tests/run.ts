#!/usr/bin/env node
// Runs the Android tests of list.ts on one device:
//   node tools/android-device-tests/run.ts --serial <adb serial> [--abi armeabi-v7a] [--apk <file>]
// The device needs a navigation bar with buttons, an on-screen keyboard and animation scales of 1.
// Build the APK first, without a device:
//   sh native/android/gradlew --project-dir native/android -I "$PWD/tools/android-device-tests/min-sdk-28.init.gradle" \
//     :bakenative:assembleDebugAndroidTest
// The init script is for a device with Android 9: it sets minSdk 28 for this one build.
// Exit status 0 only when every test of the list ran, or was skipped where the list says so.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { classFilter, deviceRunProblems, readRun } from './list.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { values: o } = parseArgs({
  options: {
    serial: { type: 'string' },
    abi: { type: 'string' },
    apk: {
      type: 'string',
      default: join(
        repo,
        'native/android/bakenative/build/outputs/apk/androidTest/debug/bakenative-debug-androidTest.apk',
      ),
    },
  },
});
const TEST_PACKAGE = 'com.bakenative.test';

function stop(why: string): never {
  console.error(`✗ ${why}`);
  process.exit(2);
}

const serial = o.serial ?? stop('--serial <adb serial> is missing');
if (!existsSync(o.apk)) stop(`no ${o.apk}: build it first (see the top of this file)`);

const read = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
const adb = (...args: string[]): string => read('adb', ['-s', serial, ...args]).replaceAll('\r', '');
const property = (name: string): string => adb('shell', 'getprop', name).trim();

/** The animation scales the window manager uses. The settings can say something else. */
const scales = (): string =>
  /Animation settings: disabled=\w+ window=[\d.]+ transition=[\d.]+ animator=[\d.]+/.exec(
    adb('shell', 'dumpsys', 'window', 'windows'),
  )?.[0] ?? 'unknown';

const api = Number(property('ro.build.version.sdk'));
const abis = property('ro.product.cpu.abilist').split(',');
const abi = o.abi ?? abis[0]!;
if (!abis.includes(abi)) stop(`this device has no ${abi}, only ${abis.join(', ')}`);
const changed = read('git', ['status', '--porcelain', '--untracked-files=no']).trim() ? ' with local changes' : '';
console.log(`commit ${read('git', ['rev-parse', 'HEAD']).trim()}${changed}`);
console.log(`APK SHA-256 ${createHash('sha256').update(readFileSync(o.apk)).digest('hex')}`);
console.log(`API ${api}, ${abi}`);
const before = scales();
if (before !== 'Animation settings: disabled=false window=1.0 transition=1.0 animator=1.0')
  stop(`the animation scales have to be 1. ${before}`);

adb('install', '-r', '-t', '--abi', abi, o.apk);
let output: string;
try {
  const runner = `${TEST_PACKAGE}/androidx.test.runner.AndroidJUnitRunner`;
  output = adb('shell', 'am', 'instrument', '-w', '-r', '--abi', abi, '-e', 'class', classFilter(), runner);
} finally {
  adb('uninstall', TEST_PACKAGE);
}

const run = readRun(output);
for (const { test, status, message } of run.results)
  console.log(`${status.padEnd(7)} ${test}${status === 'skipped' ? `: ${message}` : ''}`);
const count = (status: string): number => run.results.filter((r) => r.status === status).length;
console.log(`${count('passed')} passed, ${count('failed')} failed, ${count('skipped')} skipped; API ${api}, ${abi}`);
const problems = deviceRunProblems(run, api);
if (problems.length) {
  console.error(output.split('\n').slice(-40).join('\n'));
  for (const p of problems) console.error(`✗ ${p}`);
  process.exitCode = 1;
} else console.log('✓ every test of the list ran, or was skipped for the reason it gives');
