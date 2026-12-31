// Native numbers for examples/stress-views through `bake inspect` (a debug app, or a release one
// built with the perf monitor: Windows `windows.ts --perf-monitor`, Android
// `BAKE_RUST_FEATURES=perf-monitor`). For each square count it clicks the count button
// (`inspect act`), lets it settle, and reads over a window:
//   - the app's own numbers (`inspect state stress`): rAF FPS, JS ms/frame (the loop), views/frame
//   - `inspect perf --full` deltas over the window: the whole rAF callback, batch encode / size,
//     core apply / commit per batch, the last commit's cascade / layout / opgen, the host's
//     UI-thread frame work p50 / p95, Hermes heap; process memory from the OS
//
//   node examples/stress-views/measure-native.ts --target windows --pid <pid> [--seconds 8] [--json out.json]
// It switches the app to its auto motion first (mode-auto): the touch motion is not measured.
//   node examples/stress-views/measure-native.ts --target android --device emulator-5610 [...]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatScales, readAnimationScales } from '../../tests/e2e/support/animation-scale.ts';

const here = dirname(fileURLToPath(import.meta.url));
const bake = join(here, '../../packages/cli/dist/bake.js');
const argv = process.argv.slice(2);
const opt = (name, def?: any) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : def);
const seconds = Number(opt('--seconds', 8));
const counts = (opt('--counts') ?? '600,1200,2400,4800').split(',').map(Number);
const label = opt('--label', opt('--target', 'native'));
const where = [
  '--target',
  opt('--target', 'windows'),
  ...(opt('--pid') ? ['--pid', opt('--pid')] : []),
  ...(opt('--device') ? ['--device', opt('--device')] : []),
];
const deviceArgs = opt('--device') ? ['-s', opt('--device')] : [];
if (opt('--target') === 'android') {
  const scales = readAnimationScales((command) => {
    const result = spawnSync('adb', [...deviceArgs, 'shell', command], {
      encoding: 'utf8',
      maxBuffer: 256 << 20,
      timeout: 60000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`adb shell ${command}: ${result.stderr || result.stdout}`);
    return result.stdout;
  });
  console.error(`Android animation scales: ${formatScales(scales)}`);
  if (Object.values(scales).some((scale) => scale !== 1)) throw new Error('Expected all animation scales to be 1');
}

/** Process memory from the OS: Windows private bytes, Android total PSS. */
function memoryMB() {
  const target = opt('--target', 'windows');
  try {
    if (target === 'windows' && opt('--pid')) {
      const out = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-Command', `(Get-Process -Id ${opt('--pid')}).PrivateMemorySize64`],
        { encoding: 'utf8' },
      ).stdout;
      return Math.round(Number(out.trim()) / 1048576);
    }
    if (target === 'android') {
      const out = spawnSync(
        'adb',
        [...deviceArgs, 'shell', 'dumpsys', 'meminfo', opt('--package', 'com.bakenative.example')],
        { encoding: 'utf8' },
      ).stdout;
      const kb = Number(out.match(/TOTAL PSS:s+(d+)/)?.[1] ?? out.match(/TOTALs+(d+)/)?.[1]);
      return kb ? Math.round(kb / 1024) : null;
    }
  } catch {}
  return null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function inspect(...args) {
  const r = spawnSync(process.execPath, [bake, 'inspect', ...args, ...where], {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`bake inspect ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout);
}
function find(node, testId) {
  if (!node) return null;
  if (node.testId === testId) return node;
  for (const c of node.children ?? []) {
    const hit = find(c, testId);
    if (hit) return hit;
  }
  return null;
}

// The rAF loop that moves 400 views a frame (the default touch motion moves only what a finger
// pushes, so it is not measured).
const auto = find(inspect('tree'), 'mode-auto');
if (!auto) throw new Error('no mode-auto button in the tree');
inspect('act', 'click', auto.ref);
await sleep(500);
const rows = [];
for (const n of counts) {
  const button = find(inspect('tree'), `count-${n}`);
  if (!button) throw new Error(`no count-${n} button in the tree`);
  inspect('act', 'click', button.ref);
  await sleep(2500);
  const s0 = inspect('state', 'stress').stress;
  const p0 = inspect('perf', '--full');
  const t0 = Date.now();
  await sleep(seconds * 1000);
  const p1 = inspect('perf', '--full');
  const s1 = inspect('state', 'stress').stress;
  const secs = (Date.now() - t0) / 1000;
  const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const d = (f) => f(p1) - f(p0);
  const batches = d((p) => p.batches_received);
  const per = (f, by = batches) => r2(d(f) / 1e6 / by);
  const timerCalls = d((p) => p.js_calls?.__bakeTimer?.calls ?? 0);
  const m = p1.monitor ?? {};
  // JS / core pipelining: commits handed to the commit
  // worker and the JS thread's waits for one in flight, per batch.
  const pipelined = batches > 0 ? d((p) => p.pipeline?.commits ?? 0) / batches : 0;
  const rafCallbackMs = per((p) => p.js_calls?.__bakeTimer?.ns ?? 0, timerCalls);
  const coreApplyMs = per((p) => p.core_stages.apply.ns);
  const coreCommitMs = per((p) => p.core_stages.commit.ns);
  const pipelineWaitMs = per((p) => p.pipeline?.wait_ns ?? 0);
  // A frame's cost: JS (rAF callback + apply) then the commit when serial; the longer of the
  // two when the commit overlaps the next callback (the JS thread's waits included).
  const frameMs =
    pipelined > 0.5
      ? Math.max(rafCallbackMs + coreApplyMs + pipelineWaitMs, coreCommitMs)
      : rafCallbackMs + coreApplyMs + coreCommitMs;
  const row = {
    platform: label,
    mode: s1.mode,
    n,
    fps: r2((s1.frames - s0.frames) / secs),
    jsMs: r2(s1.jsMs),
    viewsPerFrame: s1.viewsPerFrame,
    // The whole rAF callback on the JS thread: the loop, Octane applying the signals, the batch.
    rafCallbackMs,
    frameMs: r2(frameMs),
    pipelined: r2(pipelined),
    pipelineWaitMs,
    batchEncodeMs: per((p) => p.batch_encode_ns),
    batchKB: r2(d((p) => p.batch_bytes) / 1024 / batches),
    batchDecodeMs: per((p) => p.batch_decode_ns),
    coreApplyMs,
    coreCommitMs,
    // The last commit's stages (core thread).
    cascadeMs: r2(p1.cascade_ns / 1e6),
    layoutMs: r2(p1.layout_ns / 1e6),
    opgenMs: r2(p1.opgen_ns / 1e6),
    // Host: UI-thread work of each presented frame (applying the ops).
    hostFrameP50Ms: m.ui?.frame_p50_ms ?? null,
    hostFrameP95Ms: m.ui?.frame_p95_ms ?? null,
    uiFps: m.ui?.fps ?? null,
    processMB: memoryMB(),
    hermesHeapMB: m.memory?.hermes_heap_used > 0 ? r2(m.memory.hermes_heap_used / 1048576) : null,
    nodes: p1.nodes,
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(rows, null, 2));
