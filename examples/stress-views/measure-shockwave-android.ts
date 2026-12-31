// examples/stress-views' double-tap shockwave on an Android phone, per frame.
// The app runs with the host's frame log (`--ez BakeFrameLog true`) and the JS trace
// (VITE_STRESS_TRACE=1). One run: launch, let the intro land, double-tap the stage centre (one adb
// shell, two taps), wait out the shockwave, then read:
//   - logcat (-v monotonic): JS frames (phys / flush ms, writes), commits (core stages), page
//     frames (vsync, apply, buffers, traversal end)
//   - gfxinfo framestats: RenderThread phases of the frames drawn
//   - SurfaceFlinger --latency: the presents of the app layer
// and summarizes the 1.1 s from the first JS frame with a shockwave.
//   node examples/stress-views/measure-shockwave-android.ts --device <serial> --apk <apk> [--runs 3] [--out dir] [--x 538 --y 1480]
// Build the APK with BAKE_RUST_FEATURES=perf-monitor VITE_STRESS_TRACE=1 node examples/android/android.ts
// --app examples/stress-views --release --no-run (the tap point is the stage centre on a 1080 x 2340 screen).
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { formatScales, readAnimationScales } from '../../tests/e2e/support/animation-scale.ts';

const argv = process.argv.slice(2);
const opt = (n, d?: any) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const serial = opt('--device');
const apk = opt('--apk');
const runs = Number(opt('--runs', 3));
const out = opt('--out', '.out/shockwave');
const tapX = Number(opt('--x', 538)),
  tapY = Number(opt('--y', 1480));
const PKG = 'com.bakenative.example';
const ADB = process.env.ADB ?? 'adb';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => {
  const result = spawnSync(ADB, ['-s', serial, ...a], { encoding: 'utf8', maxBuffer: 256 << 20, timeout: 60000 });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`adb ${a.join(' ')} exited ${result.status}: ${result.stderr || result.stdout}`);
  return result.stdout;
};
const sh = (c) => adb('shell', c);
const q = (v, f) => v[Math.min(v.length - 1, Math.round((v.length - 1) * f))];
const st = (xs) => {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length
    ? { n: v.length, p50: +q(v, 0.5).toFixed(2), p95: +q(v, 0.95).toFixed(2), max: +v.at(-1).toFixed(2) }
    : null;
};

function framestats(text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith('---PROFILEDATA---'));
  if (at < 0) return [];
  const head = lines[at + 1].split(',').map((x) => x.trim());
  const col = (row, k) => Number(row[head.indexOf(k)]);
  const f = [];
  for (const l of lines.slice(at + 2)) {
    if (l.startsWith('---PROFILEDATA---')) break;
    const row = l.split(',');
    if (row.length < head.length - 1 || col(row, 'Flags') !== 0) continue;
    const gpuEnd = Math.max(col(row, 'FrameCompleted'), col(row, 'GpuCompleted') || 0);
    f.push({
      vsync: col(row, 'IntendedVsync'),
      ui: (col(row, 'SyncQueued') - col(row, 'HandleInputStart')) / 1e6,
      record: (col(row, 'SyncQueued') - col(row, 'DrawStart')) / 1e6,
      syncWait: (col(row, 'SyncStart') - col(row, 'SyncQueued')) / 1e6,
      issue: (col(row, 'SwapBuffers') - col(row, 'IssueDrawCommandsStart')) / 1e6,
      gpu: (gpuEnd - col(row, 'SwapBuffers')) / 1e6,
      total: (gpuEnd - col(row, 'IntendedVsync')) / 1e6,
    });
  }
  return f;
}

const layer = () =>
  sh('dumpsys SurfaceFlinger --list').match(
    /(VRI-com\.bakenative\.example\/com\.bakenative\.example\.MainActivity\S*?#\d+)/,
  )?.[1];
const presentsRaw = (name) => (name ? sh(`dumpsys SurfaceFlinger --latency '${name}'`) : '');
const presents = (raw) =>
  raw
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((r) => r.length === 3 && r[1] > 0 && r[1] < 9e18)
    .map((r) => r[1])
    .sort((a, b) => a - b);

const scales = readAnimationScales(sh);
console.error(`Android animation scales: ${formatScales(scales)}`);
if (Object.values(scales).some((scale) => scale !== 1)) throw new Error('Expected all animation scales to be 1');
mkdirSync(out, { recursive: true });
if (apk) adb('install', '-r', apk);
const results = [];
for (let r = 0; r < runs; r++) {
  sh(`am force-stop ${PKG}`);
  sh('input keyevent KEYCODE_WAKEUP');
  sh(`am start -W -n ${PKG}/.MainActivity --ez BakeFrameLog true`);
  await sleep(7000); // the intro lands
  const front = sh('dumpsys activity activities').match(/topResumedActivity=.*?\s(\S+)\//)?.[1];
  if (front !== PKG) throw new Error(`${PKG} is not in front (${front})`);
  adb('logcat', '-c');
  sh(`dumpsys gfxinfo ${PKG} reset`);
  sh(`input tap ${tapX} ${tapY}; input tap ${tapX} ${tapY}`);
  await sleep(2500);
  const log = adb('logcat', '-d', '-v', 'monotonic');
  const gfx = sh(`dumpsys gfxinfo ${PKG} framestats`);
  const fs = framestats(gfx);
  const name = layer();
  const raw = presentsRaw(name);
  writeFileSync(
    `${out}/run${r}-surfaceflinger.txt`,
    `${name}
${raw}`,
  );
  const pr = presents(raw);
  writeFileSync(`${out}/run${r}-logcat.txt`, log);
  writeFileSync(`${out}/run${r}-gfxinfo.txt`, gfx);
  // JS frames (console lines), monotonic seconds of the log line.
  const js = [],
    commits = [],
    frames = [];
  for (const l of log.split(/\r?\n/)) {
    const ts = Number(l.match(/^\s*(\d+\.\d+)/)?.[1]) * 1e9;
    let m;
    if ((m = l.match(/stress frame t=([\d.]+) phys=([\d.]+) flush=([\d.]+) writes=(\d+) shocks=(\d+)/)))
      js.push({ at: ts, phys: +m[2], flush: +m[3], writes: +m[4], shocks: +m[5] });
    else if (
      (m = l.match(
        /BakeFrame.*commit at=(\d+) cascade=(\d+) layout=(\d+) text=(\d+) opgen=(\d+) js=(\d+) nodes=(\d+) ops=(\d+)/,
      ))
    )
      commits.push({
        at: +m[1],
        cascade: +m[2] / 1000,
        layout: +m[3] / 1000,
        opgen: +m[5] / 1000,
        js: +m[6] / 1000,
        ops: +m[8],
      });
    else if (
      (m = l.match(
        /BakeFrame.*frame vsync=(\d+) start=(\d+) drain_us=(\d+) buffers=(\d+) traversal_end=(\d+) direct=(\d+) direct_us=(\d+)/,
      ))
    ) {
      const [, vsync, start, drain, buffers, end, direct, directUs] = m.map(Number);
      frames.push({
        vsync,
        start,
        buffers,
        direct,
        drain: drain / 1000,
        directMs: directUs / 1000,
        trav: (end - start) / 1e6 - (drain + directUs) / 1000,
        lateMs: (start - vsync) / 1e6,
      });
    }
  }
  const shockJs = js.filter((x) => x.shocks > 0);
  if (!shockJs.length) {
    console.log(`run ${r}: no shockwave (double tap missed?), ${js.length} JS frames`);
    results.push({ run: r, missed: true });
    continue;
  }
  const t0 = shockJs[0].at,
    t1 = t0 + 1.1e9;
  const inW = (t) => t >= t0 && t < t1;
  const W = {
    js: js.filter((x) => inW(x.at)),
    commits: commits.filter((x) => inW(x.at)),
    frames: frames.filter((x) => inW(x.vsync)),
    fs: fs.filter((x) => inW(x.vsync)),
    pr: pr.filter(inW),
  };
  const pageFrames = W.frames.filter((f) => f.buffers > 0 || f.direct > 0);
  const directFrames = pageFrames.filter((f) => f.direct > 0);
  const gaps = W.pr.slice(1).map((x, i) => (x - W.pr[i]) / 1e6);
  const refreshPeriod = Number(raw.split('\n', 1)[0]);
  const refreshes = refreshPeriod > 0 ? Math.round(1.1e9 / refreshPeriod) : null;
  const res = {
    run: r,
    windowS: 1.1,
    jsFrames: W.js.length,
    jsPhysMs: st(W.js.map((x) => x.phys)),
    jsFlushMs: st(W.js.map((x) => x.flush)),
    writes: st(W.js.map((x) => x.writes)),
    commits: W.commits.length,
    cascadeMs: st(W.commits.map((x) => x.cascade)),
    layoutMs: st(W.commits.map((x) => x.layout)),
    opgenMs: st(W.commits.map((x) => x.opgen)),
    coreJsMs: st(W.commits.map((x) => x.js)),
    ops: st(W.commits.map((x) => x.ops)),
    pageCallbacks: W.frames.length,
    pageFrames: pageFrames.length,
    buffersPerFrame: st(pageFrames.map((f) => f.buffers)),
    uiApplyMs: st(pageFrames.map((f) => f.drain)),
    uiTraversalMs: st(pageFrames.map((f) => f.trav)),
    callbackLateMs: st(pageFrames.map((f) => f.lateMs)),
    directFrames: directFrames.length,
    directCells: st(directFrames.map((f) => f.direct)),
    directApplyMs: st(directFrames.map((f) => f.directMs)),
    rtFrames: W.fs.length,
    rtUiMs: st(W.fs.map((x) => x.ui)),
    rtRecordMs: st(W.fs.map((x) => x.record)),
    rtSyncWaitMs: st(W.fs.map((x) => x.syncWait)),
    rtIssueMs: st(W.fs.map((x) => x.issue)),
    rtGpuMs: st(W.fs.map((x) => x.gpu)),
    rtTotalMs: st(W.fs.map((x) => x.total)),
    presents: W.pr.length || null,
    presentGapMs: st(gaps),
    refreshes,
    refreshesWithoutNew: refreshes !== null && W.pr.length ? refreshes - W.pr.length : null,
    contentFps: W.pr.length ? +(W.pr.length / 1.1).toFixed(1) : null,
  };
  results.push(res);
  console.log(JSON.stringify(res));
  await sleep(500);
}
sh(`am force-stop ${PKG}`);
writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
