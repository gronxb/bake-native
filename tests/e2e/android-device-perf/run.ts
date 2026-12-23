#!/usr/bin/env node
// Cold start and list scrolling of an examples/android release APK on a real Android device.
//
//   E2E_ANDROID_SERIAL=<serial> node tests/e2e/android-device-perf/run.ts coldstart --apk <app.apk> [--n 10]
//   E2E_ANDROID_SERIAL=<serial> node tests/e2e/android-device-perf/run.ts scroll --apk <bench-scroll.apk> [--rounds 3]
//   E2E_ANDROID_SERIAL=<serial> node tests/e2e/android-device-perf/run.ts scroll --control [--rounds 3]
//
// --control scrolls the system Settings' list of all apps (a RecyclerView) the same way: what the
// device itself does with a native list.
//
// Build the APKs with examples/android/android.ts --release --no-run --app examples/app (cold start)
// and --app examples/bench-scroll (1,000 rows, no virtualization: scroll; VITE_BENCH_LIST=virtual builds
// the same rows in a List).
//
// coldstart  per launch: `am force-stop`, then `am start -W`: TotalTime is the system's launch →
//            first frame drawn of the activity (the process starts from nothing). The host's own
//            "first frame committed <n> us after load" and the adoption line are read from logcat.
//            One launch after install is dropped (dex and asset extraction). Median and p90.
// scroll     per round: `dumpsys gfxinfo <pkg> reset`, flings down to the end of the list and back
//            up, `dumpsys gfxinfo <pkg>`: frames, janky (late) frames, frame-time p50 / p90 / p99,
//            and from `dumpsys gfxinfo <pkg> framestats` (the last 120 frames, the flings up) the
//            time per phase: UI thread (input, animation, measure / layout, recording display
//            lists), RenderThread sync, issuing draw commands, and the GPU.
//
// The screen stays on (`svc power stayon usb`, left set: the device stays awake while connected). The app is
// force-stopped and the device sent HOME afterwards; the caller uninstalls the APK.
// Output: tests/e2e/.e2e/android-device-perf/<mode>.json, and a Markdown table on stdout.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAndroidDevice } from '../support/device-motion.ts';

const here = dirname(fileURLToPath(import.meta.url));
const control = process.argv.includes('--control');
const PKG = control ? 'com.android.settings' : 'com.bakenative.example';
const LAUNCH = control ? '-a android.settings.MANAGE_ALL_APPLICATIONS_SETTINGS' : `-n ${PKG}/.MainActivity`;
const argv = process.argv.slice(2);
const mode = argv[0];
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const apk = opt('--apk');
const serial = process.env.E2E_ANDROID_SERIAL;
if (!serial) throw new Error('E2E_ANDROID_SERIAL is required');
if (!['coldstart', 'scroll'].includes(mode) || (!apk && !control))
  throw new Error('usage: run.ts coldstart|scroll --apk <file>');
const adb = (args) =>
  execFileSync(process.env.ADB ?? 'adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd) => adb(['shell', cmd]).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const front = () => sh('dumpsys activity activities').match(/topResumedActivity=.*?\s(\S+)\//)?.[1];
const q = (v, f) => v[Math.round((v.length - 1) * f)];
const stat = (xs) => {
  const v = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b);
  return v.length ? { n: v.length, median: q(v, 0.5), p90: q(v, 0.9), min: v[0], max: v.at(-1) } : null;
};

/** Per-phase medians / p90 (ms) of the frames in a framestats dump (Flags 0: complete frames). */
function framestats(text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith('---PROFILEDATA---'));
  if (at < 0) return null;
  const head = lines[at + 1].split(',').map((x) => x.trim());
  const col = (row, k) => Number(row[head.indexOf(k)]);
  const frames = [];
  for (const l of lines.slice(at + 2)) {
    if (l.startsWith('---PROFILEDATA---')) break;
    const row = l.split(',');
    if (row.length < head.length - 1 || col(row, 'Flags') !== 0) continue;
    const ms = (a, b) => (col(row, b) - col(row, a)) / 1e6;
    const gpuEnd = Math.max(col(row, 'FrameCompleted'), col(row, 'GpuCompleted') || 0);
    frames.push({
      total: (gpuEnd - col(row, 'IntendedVsync')) / 1e6,
      uiInputAnimLayout: ms('HandleInputStart', 'DrawStart'),
      uiRecord: ms('DrawStart', 'SyncQueued'),
      sync: ms('SyncStart', 'IssueDrawCommandsStart'),
      issue: ms('IssueDrawCommandsStart', 'SwapBuffers'),
      gpu: (gpuEnd - col(row, 'SwapBuffers')) / 1e6,
    });
  }
  const r = { frames: frames.length };
  for (const k of ['total', 'uiInputAnimLayout', 'uiRecord', 'sync', 'issue', 'gpu']) {
    const v = frames
      .map((f) => f[k])
      .filter((x) => x >= 0)
      .sort((a, b) => a - b);
    r[k] = v.length ? { median: Math.round(q(v, 0.5) * 10) / 10, p90: Math.round(q(v, 0.9) * 10) / 10 } : null;
  }
  return r;
}

const device = {
  model: sh('getprop ro.product.model'),
  android: sh('getprop ro.build.version.release'),
  api: sh('getprop ro.build.version.sdk'),
  abi: sh('getprop ro.product.cpu.abi'),
  size: sh('wm size').replace(/^.*:\s*/, ''),
  density: sh('wm density').replace(/^.*:\s*/, ''),
  refreshHz: Number(
    sh('dumpsys display')
      .match(/renderFrameRate ([0-9.]+)|refreshRate=([0-9.]+)/)
      ?.slice(1)
      .find(Boolean) ?? NaN,
  ),
};
const out = { mode, device, apk };

if (apk) adb(['install', '-r', apk]);
checkAndroidDevice(serial);
sh('svc power stayon usb');
sh('input keyevent KEYCODE_WAKEUP');
try {
  if (mode === 'coldstart') {
    const n = Number(opt('--n', 10));
    const runs = [];
    for (let i = 0; i <= n; i++) {
      sh(`am force-stop ${PKG}`);
      await sleep(1000);
      adb(['logcat', '-c']);
      const am = sh(`am start -W -n ${PKG}/.MainActivity`);
      const total = Number(am.match(/TotalTime:\s*(\d+)/)?.[1]);
      const wait = Number(am.match(/WaitTime:\s*(\d+)/)?.[1]);
      let log = '';
      for (const end = Date.now() + 15000; Date.now() < end; await sleep(200)) {
        log = adb(['logcat', '-d', '-v', 'raw', '-s', 'BakeNative:I']);
        if (/lifecycle (adopted|remounted|mounted)/.test(log)) break;
      }
      const r = {
        totalTimeMs: total,
        waitTimeMs: wait,
        firstFrameSinceLoadMs: Number(log.match(/first frame committed (\d+) us after load/)?.[1]) / 1000,
        adoptedSinceLoadMs:
          Number(log.match(/lifecycle (?:adopted|remounted|mounted)[^\n]*\((\d+) us since load\)/)?.[1]) / 1000,
        phase: log.match(/lifecycle (adopted|remounted|mounted)/)?.[1] ?? null,
        viewsCreated: Number(log.match(/views_created=(\d+)/)?.[1] ?? NaN),
      };
      if (i > 0) runs.push(r);
      console.log(
        `launch ${i}${i ? '' : ' (dropped)'}: TotalTime ${total} ms, first frame ${r.firstFrameSinceLoadMs} ms after load, ${r.phase}`,
      );
    }
    out.n = runs.length;
    out.summary = Object.fromEntries(
      ['totalTimeMs', 'waitTimeMs', 'firstFrameSinceLoadMs', 'adoptedSinceLoadMs'].map((k) => [
        k,
        stat(runs.map((r) => r[k])),
      ]),
    );
    out.runs = runs;
    const s = out.summary;
    console.log('\n| Measure | Median | p90 |\n| --- | --- | --- |');
    console.log(
      `| Process start → first frame (\`am start -W\` TotalTime) | ${s.totalTimeMs?.median} ms | ${s.totalTimeMs?.p90} ms |`,
    );
    if (s.firstFrameSinceLoadMs)
      console.log(
        `| View load → first frame (host) | ${s.firstFrameSinceLoadMs.median.toFixed(1)} ms | ${s.firstFrameSinceLoadMs.p90.toFixed(1)} ms |`,
      );
    if (s.adoptedSinceLoadMs)
      console.log(
        `| View load → adoption done | ${s.adoptedSinceLoadMs.median.toFixed(1)} ms | ${s.adoptedSinceLoadMs.p90.toFixed(1)} ms |`,
      );
  } else {
    const rounds = Number(opt('--rounds', 3));
    const flings = Number(opt('--flings', 15));
    sh(`am force-stop ${PKG}`);
    // In front before any input (a keyguard or a system dialog would take the swipes).
    for (let i = 0; ; i++) {
      sh('input keyevent KEYCODE_WAKEUP');
      sh('wm dismiss-keyguard');
      sh(`am start -W ${LAUNCH}`);
      await sleep(4000);
      if (front() === PKG) break;
      if (i === 2) throw new Error(`${PKG} is not in front (${front()})`);
    }
    const [w, h] = device.size.split('x').map(Number);
    const x = Math.round(w / 2),
      lo = Math.round(h * 0.8),
      hi = Math.round(h * 0.25);
    const fling = (down) => {
      if (front() !== PKG) throw new Error(`${PKG} is not in front (${front()}): no swipe`);
      sh(down ? `input swipe ${x} ${lo} ${x} ${hi} 120` : `input swipe ${x} ${hi} ${x} ${lo} 120`);
    };
    out.rounds = [];
    for (let r = 0; r < rounds; r++) {
      sh(`dumpsys gfxinfo ${PKG} reset`);
      for (let i = 0; i < flings; i++) {
        fling(true);
        await sleep(400);
      }
      for (let i = 0; i < flings; i++) {
        fling(false);
        await sleep(400);
      }
      await sleep(1000);
      const t = sh(`dumpsys gfxinfo ${PKG}`);
      const num = (re) => Number(t.match(re)?.[1] ?? NaN);
      const g = {
        frames: num(/Total frames rendered:\s*(\d+)/),
        janky: num(/Janky frames:\s*(\d+)/),
        p50: num(/50th percentile:\s*(\d+)ms/),
        p90: num(/90th percentile:\s*(\d+)ms/),
        p95: num(/95th percentile:\s*(\d+)ms/),
        p99: num(/99th percentile:\s*(\d+)ms/),
        missedVsync: num(/Number Missed Vsync:\s*(\d+)/),
        slowUi: num(/Number Slow UI thread:\s*(\d+)/),
        slowDraw: num(/Number Slow issue draw commands:\s*(\d+)/),
      };
      g.jankyPct = Math.round((g.janky / g.frames) * 1000) / 10;
      g.phases = framestats(sh(`dumpsys gfxinfo ${PKG} framestats`));
      out.rounds.push(g);
      console.log(`round ${r}: ${JSON.stringify(g)}`);
    }
    const med = (k) => stat(out.rounds.map((g) => g[k]))?.median;
    console.log('\n| Round | Frames | Late frames | p50 | p90 | p99 |\n| --- | --- | --- | --- | --- | --- |');
    out.rounds.forEach((g, i) =>
      console.log(
        `| ${i + 1} | ${g.frames} | ${g.janky} (${g.jankyPct} %) | ${g.p50} ms | ${g.p90} ms | ${g.p99} ms |`,
      ),
    );
    const ph = (k) => stat(out.rounds.map((g) => g.phases?.[k]?.median))?.median;
    console.log(`
Per frame, median of the round medians (ms): UI input/animation/layout ${ph('uiInputAnimLayout')}, UI record ${ph('uiRecord')}, sync ${ph('sync')}, issue draw commands ${ph('issue')}, GPU ${ph('gpu')}, total ${ph('total')}`);
    console.log(
      `| median | ${med('frames')} | ${med('janky')} (${med('jankyPct')} %) | ${med('p50')} ms | ${med('p90')} ms | ${med('p99')} ms |`,
    );
  }
} finally {
  sh(`am force-stop ${PKG}`);
  sh('input keyevent KEYCODE_HOME');
  // The screen stays on while the device is connected (svc power stayon usb is left set).
  const dir = join(here, '../.e2e/android-device-perf');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${mode}.json`), JSON.stringify(out, null, 2));
  console.log(`device: ${JSON.stringify(device)}`);
}
