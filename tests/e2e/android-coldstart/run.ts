#!/usr/bin/env node
// Cold starts of bakenative-demo on Android (DemoActivity, a baked example in its assets),
// from logcat timestamps. Per launch: the process is force-stopped (the frame cache cleared
// unless --cache), started with `am start -W`, and the host's lines (tag BakeNative, every one
// stamped "us since load" on the view's load() clock) and the demo's (tag BakeNativeDemo, ms since
// process start) are read once the root adopted. Reports per milestone the median / p10 / p90
// reports the order of the first frame and the Hermes VM load (Hermes loads on the core's JS
// thread in parallel; the first screen never waits for it), and fails unless every launch is
// adopted with no views created.
//   E2E_ANDROID_SERIAL=emulator-5580 node tests/e2e/android-coldstart/run.ts [--example app] [--n 30] [--cache]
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
const cache = argv.includes('--cache');
const serial = process.env.E2E_ANDROID_SERIAL ?? process.env.ANDROID_SERIAL;
if (!serial) throw new Error('E2E_ANDROID_SERIAL is required (an emulator you booted)');
if (RESERVED.includes(serial)) throw new Error(`${serial} is reserved for another project`);
const adb = (args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd) => adb(['shell', cmd]).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

checkAndroidDevice(serial);
const runs = [];
for (let i = 0; i < n + 1; i++) {
  sh(`am force-stop ${PKG}`);
  if (!cache) sh(`run-as ${PKG} rm -rf cache/bakenative/frames`);
  adb(['logcat', '-c']);
  sh(`am start -W -n ${PKG}/.DemoActivity --es example ${example}`);
  let log = '';
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    log = adb(['logcat', '-d', '-v', 'raw', '-s', 'BakeNative:I', 'BakeNativeDemo:I']);
    if (/lifecycle=(adopted|remounted|mounted)/.test(log)) break;
    await sleep(200);
  }
  const us = (re) => {
    const m = log.match(re);
    return m ? Number(m[1]) / 1000 : null;
  };
  const ms = (re) => {
    const m = log.match(re);
    return m ? Number(m[1]) : null;
  };
  const r = {
    firstScreenSinceLoad: us(/first screen: \d+ views in \d+ us \((\d+) us since load\)/),
    firstFrameSinceLoad: us(/first frame committed (\d+) us after load/),
    hermesLoadedSinceLoad: us(/hermes: loaded the bridge library[^\n]*\((\d+) us since load\)/),
    hbcRunSinceLoad: us(/hermes: app\.hbc loaded and run[^\n]*\((\d+) us since load\)/),
    adoptedSinceLoad: us(/lifecycle (?:adopted|remounted|mounted)[^\n]*\((\d+) us since load\)/),
    firstFrameAtProcessMs: ms(/first_frame since_load_us=\d+ at_ms=(\d+)/),
    adoptedAtProcessMs: ms(/lifecycle=(?:adopted|remounted|mounted) [^\n]*at_ms=(\d+)/),
    // The take-over (not the first screen's `frame` phase, whose views are the snapshot's).
    phase: log.match(/lifecycle=(adopted|remounted|mounted)/)?.[1],
    viewsCreated: Number(
      log.match(/lifecycle=(?:adopted|remounted|mounted) matched=\d+ views_created=(\d+)/)?.[1] ?? NaN,
    ),
    firstFrameBeforeHbcRun: null,
    cacheHit: /frame cache: hit/.test(log),
  };
  r.firstFrameBeforeHbcRun =
    r.firstFrameSinceLoad != null && r.hbcRunSinceLoad != null ? r.firstFrameSinceLoad < r.hbcRunSinceLoad : null;
  if (i > 0) runs.push(r); // the first launch after install warms the dex / asset extraction
}
sh(`am force-stop ${PKG}`);

const stat = (k) => {
  const v = runs
    .map((r) => r[k])
    .filter((x) => typeof x === 'number' && !Number.isNaN(x))
    .sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (f) => v[Math.round((v.length - 1) * f)];
  return { n: v.length, median: q(0.5), p10: q(0.1), p90: q(0.9) };
};
const keys = [
  'firstScreenSinceLoad',
  'firstFrameSinceLoad',
  'hermesLoadedSinceLoad',
  'hbcRunSinceLoad',
  'adoptedSinceLoad',
  'firstFrameAtProcessMs',
  'adoptedAtProcessMs',
];
const summary = Object.fromEntries(keys.map((k) => [k, stat(k)]));
const before = runs.filter(
  (r) =>
    r.firstFrameSinceLoad != null && r.hermesLoadedSinceLoad != null && r.firstFrameSinceLoad < r.hermesLoadedSinceLoad,
).length;
const phases = runs.reduce((a, r) => ({ ...a, [r.phase]: (a[r.phase] ?? 0) + 1 }), {});
const created = runs.reduce((a, r) => a + (r.viewsCreated || 0), 0);
const out = {
  example,
  n: runs.length,
  cache,
  summary,
  firstFrameBeforeHermes: before,
  phases,
  viewsCreatedTotal: created,
  runs,
};
const artifacts = join(here, '../.e2e/android-coldstart');
mkdirSync(artifacts, { recursive: true });
writeFileSync(join(artifacts, `${example}${cache ? '-cache' : ''}.json`), JSON.stringify(out, null, 2));
console.log(`${example}: ${runs.length} cold starts${cache ? ' (frame cache kept)' : ''}`);
for (const k of keys) {
  const s = summary[k];
  console.log(
    `  ${k.padEnd(24)} ${s ? `${s.median.toFixed(1)} ms (p10 ${s.p10.toFixed(1)}, p90 ${s.p90.toFixed(1)})` : '-'}`,
  );
}
console.log(
  `  first frame before Hermes loaded: ${before}/${runs.length}; phases ${JSON.stringify(phases)}; views created at adoption: ${created}`,
);
// Hermes loads on the core's JS thread in parallel with the first screen (it never blocks it):
// the order is reported, the gate is the adoption (no views created).
process.exitCode = created === 0 && Object.keys(phases).every((p) => p === 'adopted') ? 0 : 1;
