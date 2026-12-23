#!/usr/bin/env node
// Prewarm on Android: "open → first frame" with and without a prewarm, and the no-JS check.
//   E2E_ANDROID_SERIAL=emulator-5580 node tests/e2e/android-prewarm/run.ts [--example app] [--n 30]
// Runs bakenative-demo's PrewarmBenchActivity (debug APK with the baked examples in assets/bakenative/,
// see native/android/bakenative/README.md) in a fresh process and prints its summary: per arm
// (cold, hit, relayout) the median / p10 / p90 of open → first frame and of the first_screen call
// on main, the prewarm outcomes, and the no-JS check (bake_vm_count: no Hermes runtime while
// prewarmed; one after a view hydrates). Fails if the check fails or an arm
// did not get its outcome. Take numbers only while the 15-minute load average is low.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAndroidDevice } from '../support/device-motion.ts';

const here = dirname(fileURLToPath(import.meta.url));
const PKG = 'com.bakenative.demo';
const RESERVED = ['emulator-5554', 'emulator-5556', 'emulator-5558'];
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const example = opt('--example', 'app');
const n = Number(opt('--n', 30));
const serial = process.env.E2E_ANDROID_SERIAL ?? process.env.ANDROID_SERIAL;
if (!serial) throw new Error('E2E_ANDROID_SERIAL is required (an emulator you booted)');
if (RESERVED.includes(serial)) throw new Error(`${serial} is reserved for another project`);
const adb = (args, o = {}) =>
  execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, ...o });
const sh = (cmd) => adb(['shell', cmd]).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

checkAndroidDevice(serial);
const out = `bench-${example}.json`;
sh(`am force-stop ${PKG}`);
sh(`run-as ${PKG} rm -f files/${out}`);
sh(`am start -W -n ${PKG}/.PrewarmBenchActivity --es example ${example} --ei n ${n} --es out ${out}`);
let json;
const end = Date.now() + 10 * 60_000;
while (Date.now() < end) {
  try {
    json = JSON.parse(adb(['exec-out', `run-as ${PKG} cat files/${out}`]));
    break;
  } catch {
    await sleep(1000);
  }
}
sh(`am force-stop ${PKG}`);
if (!json) throw new Error('no result after 10 minutes (logcat -s BakeNativeBench)');
const artifacts = join(here, '../.e2e/android-prewarm');
mkdirSync(artifacts, { recursive: true });
writeFileSync(join(artifacts, out), JSON.stringify(json, null, 2));

const failures = [];
const c = json.noJs ?? {};
if (c.vmsAtReady !== 0) failures.push(`${c.vmsAtReady} Hermes runtime(s) while prewarmed`);
if (c.layoutStage !== 'READY') failures.push(`layout prewarm ${c.layoutStage}`);
if (json.hydrated?.vms !== 1) failures.push(`${json.hydrated?.vms} runtimes after one hydration (expected 1)`);
const want = { cold: 'none', hit: 'hit', relayout: 'relayout' };
const fmt = (s) =>
  s?.median == null ? '-' : `${s.median.toFixed(2)} (p10 ${s.p10.toFixed(2)}, p90 ${s.p90.toFixed(2)})`;
console.log(`${json.device}, ${example}, view ${json.sizeDp.join('×')} dp, N=${n} per arm`);
console.log(
  'arm        open→first frame ms           open→first screen in views ms  first_screen on main ms     core layout in it ms        outcomes',
);
for (const [arm, s] of Object.entries(json.summary)) {
  console.log(
    `${arm.padEnd(10)} ${fmt(s.openToFirstFrameMs).padEnd(30)} ${fmt(s.openToFirstScreenMs).padEnd(30)} ${fmt(s.firstScreenMs).padEnd(27)} ${fmt(s.coreMs).padEnd(27)} ${JSON.stringify(s.outcomes)}`,
  );
  const bad = Object.keys(s.outcomes).filter((o) => o !== want[arm]);
  if (bad.length) failures.push(`${arm}: outcomes ${JSON.stringify(s.outcomes)}`);
}
console.log(`no-JS: Hermes runtimes at ready ${c.vmsAtReady}; after hydration ${json.hydrated?.vms} runtime(s)`);
console.log(
  `memory: file level ${c.fileLevel?.frameBytes} B frame, native heap +${c.fileLevel?.nativeHeapDelta} B; ` +
    `layout level ${c.layoutLevel?.frameBytes} B frame + ${c.layoutLevel?.opsBytes} B ops, native heap +${c.layoutLevel?.nativeHeapDelta} B`,
);
for (const f of failures) console.log(`✗ ${f}`);
process.exitCode = failures.length ? 1 : 0;
