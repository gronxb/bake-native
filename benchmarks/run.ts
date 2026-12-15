#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectConnectedDevices } from '../tests/e2e/bench/device-detect.ts';
import { CACHE_DIR } from './fingerprint.ts';
import { LATEST_JSON, renderAll } from './render-results.ts';
import { TRACES_DIR_PATH } from '../tests/e2e/bench/bench-lib.ts';
import { VIDEOS_DIR } from './video/capture.ts';
import { probeIosRecordingSupport } from './video/record.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const E2E_DIR = resolve(REPO, 'tests/e2e');
const args = process.argv.slice(2);
const e2eArgs = [];
const targets = [];
const greps = [];
const env: Record<string, string | undefined> = { ...process.env, BENCH_SKIP_RENDER: '1', BENCH_RUN_CLI: '1' };
const latestJson = resolve(process.env.BENCH_LATEST_JSON || LATEST_JSON);
const videosDir = resolve(process.env.BENCH_VIDEOS_DIR || VIDEOS_DIR);
const tracesDir = resolve(process.env.BENCH_TRACES_DIR || TRACES_DIR_PATH);
let doDeploy = false;
let forceResumability = false;
let skipResumability = process.env.BENCH_SKIP_RESUMABILITY === '1';

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: pnpm bench:run [options]

Measure A / B / C / D / E1 on connected physical devices (plus E2 cold-Hermes
resumability when available), collect Perfetto traces, record separate four-way
videos for A / B / C / E1, and update all benchmark docs, charts, and rankings together.

Options:
  --target <ios|android>          Select a platform (default: one device per connected platform)
  --grep <pattern>                Select workloads (e.g. "A:", "B:", "C1", "D1", "E1")
  --rebuild                       Rebuild Bake Native Android APKs / all iOS apps
  --skip-prepare                  Skip building apps and pre-installing iOS apps
  --skip-video                    Measure and update docs without recording
  --resumability                  Also run E2 cold-Hermes 14-arm resumability suite
  --skip-resumability             Skip automatic E2 resumability refresh on full runs
  --deploy                        Also deploy the updated docs, traces, and videos to bake-native.com

Environment:
  BENCH_IOS_DEVICE=<udid>         Select a specific connected iPhone
  BENCH_ANDROID_SERIAL=<serial>   Select a specific connected Android phone
  BENCH_ANDROID_WORKSPACE=<path>  Prepared Android benchmark workspace (Windows default: C:/bakebuild/bench-a18)
  BENCH_ANDROID_APKS=<path>       Use the release APKs from this directory instead
  BENCH_COIN_RUNS=<n>             Cold runs per arm for A (default: 3)
  BENCH_BALL_COUNTS=<csv>         Ball counts for B (default: 100,200,300,500,1000)
  BENCH_COLD_RUNS=<n>             Interleaved cold launches for C (default: 5)
  BENCH_INTERACTION_RUNS=<n>      Runs per tap-delay bucket for D (default: 3)
  BENCH_TAP_DELAYS=<csv>          Tap offsets in ms for D (default: 0,16,50,100,200)
  BENCH_LARGE20_RUNS=<n>          Interleaved cold launches for E1 (default: 5)
`);
  process.exit(0);
}

function runCommand(args, cwd) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command failed (${result.status ?? result.signal}): ${args[0]}`);
}

function publish(source, destination) {
  const temp = `${destination}.tmp.${process.pid}`;
  try {
    copyFileSync(source, temp);
    renameSync(temp, destination);
  } finally {
    rmSync(temp, { force: true });
  }
}

function main() {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--rebuild') env.BENCH_REBUILD = '1';
    else if (a === '--skip-prepare') env.BENCH_SKIP_PREPARE = '1';
    else if (a === '--skip-video') env.BENCH_SKIP_VIDEO = '1';
    else if (a === '--resumability') forceResumability = true;
    else if (a === '--skip-resumability') skipResumability = true;
    else if (a === '--deploy') doDeploy = true;
    else if (a === '--target' || a === '--grep') {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error(`${a} requires a value`);
      (a === '--target' ? targets : greps).push(value);
      e2eArgs.push(a, value);
    } else {
      e2eArgs.push(a);
    }
  }

  const connected = detectConnectedDevices();
  const wanted = targets.length
    ? targets.flatMap((target) => target.split(','))
    : [...new Set(connected.map((d) => d.platform))];
  if (!wanted.length) throw new Error('No physical benchmark device connected.');
  for (const platform of wanted) {
    const device = connected.find((d) => d.platform === platform);
    if (!device) throw new Error(`No connected physical device for --target ${platform}`);
    if (platform === 'ios' && env.BENCH_SKIP_VIDEO !== '1') {
      const support = probeIosRecordingSupport(device.deviceId);
      if (!support.available) throw new Error(`${support.reason}. Use --skip-video for a measurement-only run.`);
    }
  }
  if (doDeploy && (process.env.BENCH_SKIP_RENDER === '1' || latestJson !== LATEST_JSON || videosDir !== VIDEOS_DIR)) {
    throw new Error('--deploy requires the production benchmark results and generated docs.');
  }

  env.BENCH_TARGET_FILTER = wanted.join(',');
  env.BENCH_GREP = greps.join('|');
  mkdirSync(CACHE_DIR, { recursive: true });
  const staged = mkdtempSync(resolve(CACHE_DIR, 'run-'));
  try {
    env.BENCH_LATEST_JSON = resolve(staged, 'latest.json');
    env.BENCH_VIDEOS_DIR = resolve(staged, 'videos');
    env.BENCH_TRACES_DIR = resolve(staged, 'traces');
    copyFileSync(latestJson, env.BENCH_LATEST_JSON);
    mkdirSync(env.BENCH_VIDEOS_DIR);
    mkdirSync(env.BENCH_TRACES_DIR);
    runCommand(
      [resolve(E2E_DIR, 'node_modules/e2e/dist/cli/bin.js'), 'run', '--config', 'pipeline.bench.config.ts', ...e2eArgs],
      E2E_DIR,
    );

    const headlessBin = resolve(
      REPO,
      'native/rust/target/release',
      process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless',
    );
    const runResumability = forceResumability || (!skipResumability && !greps.length && existsSync(headlessBin));
    if (runResumability) {
      console.log('[bench:run] running E2 cold-Hermes resumability suite (benchmarks/lazy-chunks-bench.ts)...');
      runCommand([resolve(REPO, 'benchmarks/lazy-chunks-bench.ts'), '--merge-latest'], REPO);
    }

    mkdirSync(videosDir, { recursive: true });
    for (const name of readdirSync(env.BENCH_VIDEOS_DIR)) {
      publish(resolve(env.BENCH_VIDEOS_DIR, name), resolve(videosDir, name));
    }
    mkdirSync(tracesDir, { recursive: true });
    for (const name of readdirSync(env.BENCH_TRACES_DIR)) {
      publish(resolve(env.BENCH_TRACES_DIR, name), resolve(tracesDir, name));
    }
    publish(env.BENCH_LATEST_JSON, latestJson);
    if (process.env.BENCH_SKIP_RENDER !== '1') renderAll({ check: false, jsonPath: latestJson });
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
  if (doDeploy) {
    console.log('[bench:run] deploying the updated docs and videos to bake-native.com');
    runCommand([process.env.npm_execpath, '--filter', '@bake-native/docs', 'run', 'deploy'], REPO);
  }
}

try {
  main();
} catch (error) {
  console.error(`[bench:run] ${error.message}`);
  process.exitCode = 1;
}
