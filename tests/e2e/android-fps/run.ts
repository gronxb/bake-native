#!/usr/bin/env node
// Android frame pacing of the showcase on the Rust core, with the system Settings
// app measured in the same window as a control (an emulator that janks Settings cannot judge us).
//   E2E_ANDROID_SERIAL=emulator-5580 node tests/e2e/android-fps/run.ts [--runs 3] [--force]
// Needs the release demo APK (native/android: build-rust.sh without BAKE_RUST_FAST, i.e. fat LTO,
// then `./gradlew :bakenative-demo:assembleRelease`) with the real example bundles (bake build
// --target android --bake --root examples/showcase): live ticks and motion are what is measured.
//
// Refuses to run while the host's 15-minute load average is 40 or more (`sysctl -n vm.loadavg`;
// earlier numbers taken at load 59 showed Settings itself janking 86% of frames); the load is
// logged before and after every scenario.
//
// Scenarios (each: `dumpsys gfxinfo <pkg> reset`, the interaction, `dumpsys gfxinfo <pkg>`):
//   fling     Markets (5,000-row List, 40 rows ticking): 8 flings up, 4 down
//   ticks     Markets, no input, 10 s of 100 ms live ticks (price chips, charts, rings)
//   motion    Markets ↔ Motion tab 5 times (380 ms thumb transition, the Motion page's
//             keyframes and transitions: Motion on Android)
//   settings  com.android.settings: the same 12 flings (control)
// Output: tests/e2e/.e2e/android-fps/<timestamp>.json + .md (jank %, frame-time percentiles,
// slow UI thread / slow issue draw commands / missed vsync counts, the GPU renderer).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentDevice } from '../agent-device-runner.ts';
import { checkAndroidDevice } from '../support/device-motion.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const PKG = 'com.bakenative.demo';
const SETTINGS = 'com.android.settings';
const RESERVED = ['emulator-5554', 'emulator-5556', 'emulator-5558'];
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const runs = Number(opt('--runs', 3));
const apk = opt(
  '--apk',
  join(repo, 'native/android/bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk'),
);
const serial = process.env.E2E_ANDROID_SERIAL ?? process.env.ANDROID_SERIAL;
if (!serial) throw new Error('E2E_ANDROID_SERIAL is required (an emulator you booted)');
if (RESERVED.includes(serial)) throw new Error(`${serial} is reserved for another project`);
if (!existsSync(apk)) throw new Error(`${apk} missing: ./gradlew :bakenative-demo:assembleRelease`);

const adb = (args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd) => adb(['shell', cmd]).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const load = () =>
  execFileSync('sysctl', ['-n', 'vm.loadavg'], { encoding: 'utf8' })
    .replace(/[{}]/g, '')
    .trim()
    .split(/\s+/)
    .map(Number);

const l0 = load();
if (l0[2] >= 40 && !argv.includes('--force')) {
  throw new Error(
    `15-minute load average ${l0[2]} ≥ 40: measurements would not be valid (wait, or --force to record anyway)`,
  );
}

checkAndroidDevice(serial);
sh('wm size reset');
sh('wm density reset');
adb(['install', '-r', apk]);
const [w, h] = sh('wm size')
  .match(/(\d+)x(\d+)/)
  .slice(1)
  .map(Number);
const cx = Math.round(w / 2);

/** Parses `dumpsys gfxinfo <pkg>` (the app's own frame stats since the last reset). */
function gfx(pkg) {
  const t = sh(`dumpsys gfxinfo ${pkg}`);
  const num = (re) => Number(t.match(re)?.[1] ?? NaN);
  const pct = (p) => num(new RegExp(`^${p}th percentile: (\\d+)ms`, 'm'));
  const gpct = (p) => num(new RegExp(`^GPU ${p}th percentile: (\\d+)ms`, 'm'));
  return {
    frames: num(/Total frames rendered: (\d+)/),
    janky: num(/Janky frames: (\d+)/),
    jankyPct: num(/Janky frames: \d+ \(([\d.]+)%\)/),
    p50: pct(50),
    p90: pct(90),
    p95: pct(95),
    p99: pct(99),
    gpuP50: gpct(50),
    gpuP90: gpct(90),
    gpuP95: gpct(95),
    gpuP99: gpct(99),
    missedVsync: num(/Number Missed Vsync: (\d+)/),
    highInputLatency: num(/Number High input latency: (\d+)/),
    slowUiThread: num(/Number Slow UI thread: (\d+)/),
    slowBitmapUploads: num(/Number Slow bitmap uploads: (\d+)/),
    slowIssueDraw: num(/Number Slow issue draw commands: (\d+)/),
    deadlineMissed: num(/Number Frame deadline missed: (\d+)/),
    deadlineMissedLegacy: num(/Number Frame deadline missed \(legacy\): (\d+)/),
  };
}

/**
 * Per-phase frame times (ms, p50/p90/p99) from `dumpsys gfxinfo <pkg> framestats` (the last 120
 * frames): where a frame's time goes, UI thread vs RenderThread vs the GPU / buffer queue.
 */
function framestats(pkg) {
  const lines = sh(`dumpsys gfxinfo ${pkg} framestats`).split('\n');
  const hi = lines.findIndex((l) => l.startsWith('Flags,'));
  if (hi < 0) return null;
  const head = lines[hi].split(',');
  const col = (n) => head.indexOf(n);
  const rows = [];
  for (let i = hi + 1; i < lines.length && !lines[i].startsWith('---'); i++) {
    const c = lines[i].split(',');
    if (c.length > 10 && c[0] === '0') rows.push(c.map(Number));
  }
  const q = (xs, f) => xs[Math.min(xs.length - 1, Math.floor(xs.length * f))];
  const stat = (xs) => {
    xs = xs.filter((x) => x >= 0 && x < 1000).sort((a, b) => a - b);
    return xs.length ? [0.5, 0.9, 0.99].map((f) => Math.round(q(xs, f) * 10) / 10) : null;
  };
  const span = (a, b) => stat(rows.map((r) => (r[col(b)] - r[col(a)]) / 1e6));
  return {
    frames: rows.length,
    total: span('IntendedVsync', 'FrameCompleted'),
    uiThread: span('IntendedVsync', 'SyncStart'),
    recordDraw: span('PerformTraversalsStart', 'SyncStart'),
    issueDraw: span('IssueDrawCommandsStart', 'SwapBuffers'),
    gpu: span('SwapBuffers', 'GpuCompleted'),
    dequeueBuffer: stat(rows.map((r) => r[col('DequeueBufferDuration')] / 1e6)),
  };
}

async function flings(n, dir) {
  for (let i = 0; i < n; i++) {
    // A fast 600 px swipe in 60 ms: a fling that keeps scrolling after the finger lifts.
    const [y0, y1] =
      dir === 'up'
        ? [Math.round(h * 0.75), Math.round(h * 0.75) - 600]
        : [Math.round(h * 0.3), Math.round(h * 0.3) + 600];
    sh(`input swipe ${cx} ${y0} ${cx} ${y1} 60`);
    await sleep(900);
  }
}

async function launchShowcase() {
  sh(`am force-stop ${PKG}`);
  sh('logcat -c');
  sh(`am start -W -n ${PKG}/.DemoActivity --es example showcase`);
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    if (/lifecycle=(adopted|mounted|remounted)/.test(adb(['logcat', '-d', '-s', 'BakeNativeDemo']))) break;
    await sleep(200);
  }
  await sleep(2500); // control sizes measured at idle, first frames done
}

async function measure(name, pkg, act) {
  const before = load();
  sh(`dumpsys gfxinfo ${pkg} reset`);
  await act();
  const g = gfx(pkg);
  const fs = framestats(pkg);
  const after = load();
  console.log(
    `${name.padEnd(9)} frames ${String(g.frames).padStart(4)}  jank ${String(g.jankyPct).padStart(5)}%  p50/90/95/99 ${g.p50}/${g.p90}/${g.p95}/${g.p99} ms  ` +
      `slowUI ${g.slowUiThread} slowDraw ${g.slowIssueDraw} missedVsync ${g.missedVsync}  load15 ${before[2]}→${after[2]}`,
  );
  if (fs)
    console.log(
      `          framestats p50/p90/p99 ms: UI thread ${fs.uiThread?.join('/')}  record ${fs.recordDraw?.join('/')}  issue ${fs.issueDraw?.join('/')}  GPU ${fs.gpu?.join('/')}  dequeue ${fs.dequeueBuffer?.join('/')}`,
    );
  return { scenario: name, pkg, ...g, framestats: fs, load: { before, after } };
}

/**
 * Where the nodes labelled `labels` are (px), from one agent-device snapshot taken before the
 * measurement (the session is closed right after): input during it is a plain `input tap`, so no
 * automation helper loads the device inside the measured window. (`uiautomator dump` cannot be
 * used: it waits for an idle screen, and the showcase ticks.)
 */
function boundsOf(labels) {
  const ad = (...a) =>
    agentDevice([...a, '--serial', serial, '--platform', 'android', '--session', 'android-fps'], {
      encoding: 'utf8',
      maxBuffer: 16 << 20,
    });
  const found = {};
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (labels.includes(o.label) && o.rect && !found[o.label])
      found[o.label] = [Math.round(o.rect.x + o.rect.width / 2), Math.round(o.rect.y + o.rect.height / 2)];
    for (const v of Object.values(o)) walk(v);
  };
  try {
    walk(JSON.parse(ad('snapshot', '-i', '--json')));
  } finally {
    try {
      ad('close');
    } catch {
      /* no session */
    }
  }
  for (const l of labels) if (!found[l]) throw new Error(`no "${l}" on screen`);
  return labels.map((l) => found[l]);
}
const tap = ([x, y]) => sh(`input tap ${x} ${y}`);

const results = [];
const renderer =
  sh('dumpsys SurfaceFlinger')
    .split('\n')
    .find((l) => /GLES:/.test(l))
    ?.trim() ?? 'unknown';
console.log(`renderer: ${renderer}\nload before: ${l0.join(' ')}`);
try {
  await launchShowcase();
  const [motionTab, marketsTab] = boundsOf(['Motion', 'Markets']);
  for (let r = 0; r < runs; r++) {
    await launchShowcase();
    results.push(
      await measure('fling', PKG, async () => {
        await flings(8, 'up');
        await flings(4, 'down');
      }),
    );
    await launchShowcase();
    results.push(await measure('ticks', PKG, () => sleep(10000)));
    await launchShowcase();
    results.push(
      await measure('motion', PKG, async () => {
        for (let i = 0; i < 5; i++) {
          tap(motionTab);
          await sleep(1500);
          tap(marketsTab);
          await sleep(1500);
        }
      }),
    );
    sh(`am force-stop ${SETTINGS}`);
    sh('am start -W -a android.settings.SETTINGS');
    await sleep(2500);
    results.push(
      await measure('settings', SETTINGS, async () => {
        await flings(8, 'up');
        await flings(4, 'down');
      }),
    );
  }
} finally {
  sh(`am force-stop ${PKG}`);
  sh(`am force-stop ${SETTINGS}`);
}

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const summary = {};
for (const s of ['fling', 'ticks', 'motion', 'settings']) {
  const rs = results.filter((x) => x.scenario === s);
  summary[s] = Object.fromEntries(
    [
      'frames',
      'jankyPct',
      'p50',
      'p90',
      'p95',
      'p99',
      'slowUiThread',
      'slowIssueDraw',
      'missedVsync',
      'deadlineMissed',
    ].map((k) => [k, median(rs.map((x) => x[k]))]),
  );
  // Framestats phases: the median over runs of each percentile.
  for (const k of ['uiThread', 'recordDraw', 'issueDraw', 'gpu', 'dequeueBuffer']) {
    summary[s][k] = [0, 1, 2].map((i) => median(rs.map((x) => x.framestats?.[k]?.[i])));
  }
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = join(here, '../.e2e/android-fps');
mkdirSync(dir, { recursive: true });
const report = {
  serial,
  device: sh('getprop ro.product.model'),
  api: sh('getprop ro.build.version.sdk'),
  display: `${w}x${h}`,
  renderer,
  apk,
  load: { start: l0, end: load() },
  runs,
  summary,
  results,
};
writeFileSync(join(dir, `${stamp}.json`), JSON.stringify(report, null, 2));
const md = [
  '| scenario | frames | jank % | p50 | p90 | p95 | p99 (ms) | slow UI thread | slow issue draw | missed vsync |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
];
for (const [s, m] of Object.entries(summary)) {
  md.push(
    `| ${s} | ${m.frames} | ${m.jankyPct} | ${m.p50} | ${m.p90} | ${m.p95} | ${m.p99} | ${m.slowUiThread} | ${m.slowIssueDraw} | ${m.missedVsync} |`,
  );
}
md.push(
  '',
  'Framestats (last 120 frames of each run), ms p50 / p90 / p99:',
  '',
  '| scenario | UI thread (vsync → sync) | record (traversal → sync) | issue draw | GPU (swap → done) | dequeue buffer |',
  '| --- | --- | --- | --- | --- | --- |',
);
for (const [s, m] of Object.entries(summary))
  md.push(
    `| ${s} | ${m.uiThread.join(' / ')} | ${m.recordDraw.join(' / ')} | ${m.issueDraw.join(' / ')} | ${m.gpu.join(' / ')} | ${m.dequeueBuffer.join(' / ')} |`,
  );
md.push(
  '',
  `Medians of ${runs} runs. ${report.device} API ${report.api} ${report.display}, ${renderer}. Load (1/5/15 min) ${l0.join(' ')} → ${report.load.end.join(' ')}.`,
);
writeFileSync(join(dir, `${stamp}.md`), md.join('\n') + '\n');
console.log('\n' + md.join('\n'));
