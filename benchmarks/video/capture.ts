#!/usr/bin/env node
/**
 * Mechanically records 4-way physical-device benchmark videos (A · CoinList, B · 1,000 Balls,
 * C · Norrow Cold Start, E · Large20), composes them ranked #1 -> #4 into `docs/public/videos/bench/`,
 * writes the video manifest into `benchmarks/results/latest.json`, and re-syncs all docs.
 *
 * Called automatically at the end of each `pnpm bench:run` section (after timed telemetry finishes
 * so recording overhead never affects measurements), or directly via:
 *   pnpm bench:video                          # record all sections on connected iOS / Android
 *   pnpm bench:video --target android         # record only connected Android device
 *   pnpm bench:video --target ios --only a,c  # record only A and C on wired iOS device
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LATEST_JSON,
  rankBallsCapacity,
  rankCoinList,
  rankColdStart,
  rankFirstInteraction,
  recommendedBallsVideoCount,
  renderAll,
} from '../render-results.ts';
import { androidArms, checkAndroidApks, ensureAndroidApkInstalled } from '../android-arms.ts';
import { IOS_ARMS } from '../../tests/e2e/bench/bench-lib.ts';
import { detectConnectedDevices } from '../../tests/e2e/bench/device-detect.ts';
import { composeFourWayVideo } from './compose.ts';
import { probeIosRecordingSupport, recordAndroidClip, recordIosClip } from './record.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '../..');
export const VIDEOS_DIR = resolve(REPO, 'docs/public/videos/bench');

const SECTION_SLUG = { A: 'a-coinlist', B: 'b-balls', C: 'c-coldstart', E: 'e-large20' };

function fmt(n, d = 1) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(d) : '—';
}

function shortDevice(name) {
  return String(name ?? '').replace(/^Apple\s+|^Samsung\s+/i, '');
}

function buildStatLine(section, row, platform) {
  const unit = platform === 'ios' ? 'MiB' : 'MB';
  if (section === 'A') {
    const fpsStr = `${fmt(row.fps, platform === 'ios' ? 2 : 1)} FPS`;
    const cpuStr = `${fmt(row.cpuMsPerSec, 0)} ms/s`;
    const memStr = `${fmt(row.memEndMb, 1)} ${unit}`;
    const dropStr = (row.drops25 ?? 0) > 0 ? ` · ${row.drops25} drops` : '';
    return `${fpsStr}${dropStr} · ${cpuStr} · ${memStr}`;
  }
  if (section === 'B') {
    const cap =
      typeof row.sustainedBalls === 'number'
        ? row.sustainedBalls > 0
          ? `${row.sustainedBalls.toLocaleString('en-US')}${row.reachedCeiling === false ? '+' : ''} balls`
          : `<${row.minTestedBalls ?? 100} balls`
        : null;
    const rate = row.stalledJs
      ? 'JS stalled'
      : row.rafPerSec != null && platform === 'android'
        ? `${row.rafPerSec} rAF/s`
        : `${fmt(row.fps, 1)} FPS`;
    const lead = cap ? `${cap} · ${rate}` : rate;
    return `${lead} · ${fmt(row.cpuMsPerSec, 0)} ms/s · ${fmt(row.memEndMb, 1)} ${unit}`;
  }
  if (section === 'E')
    return `First Frame ${fmt(row.firstContentMs, 2)} ms\nTime to First Interaction ${fmt(row.firstSuccessfulInteractionMs, 2)} ms`;
  // C: Cold Start
  const inter =
    row.interactiveMs != null && row.interactiveMs > row.firstContentMs + 1
      ? ` (JS ${fmt(row.interactiveMs, 0)} ms)`
      : '';
  const mem = row.memAtFirstMb != null ? ` · ${fmt(row.memAtFirstMb, 1)} ${unit}` : '';
  return `${fmt(row.firstContentMs, 1)} ms${inter}${mem}`;
}

function returnIosToHome(deviceId) {
  try {
    execFileSync('agent-device', ['home', '--platform', 'ios', '--udid', deviceId], {
      stdio: 'ignore',
      timeout: 15_000,
    });
  } catch {
    // Fallback: best-effort if agent-device is unavailable
  }
}

function terminateIosPid(deviceId, pid) {
  if (!pid) return;
  try {
    execFileSync(
      'xcrun',
      ['devicectl', 'device', 'process', 'terminate', '--device', deviceId, '--pid', String(pid), '--kill'],
      { stdio: 'ignore', timeout: 8_000 },
    );
  } catch {}
}

function launchIosArm(deviceId, arm) {
  const tmpJson = join(tmpdir(), `bn-launch-${process.pid}-${Date.now()}.json`);
  try {
    execFileSync(
      'xcrun',
      [
        'devicectl',
        'device',
        'process',
        'launch',
        '--device',
        deviceId,
        '--terminate-existing',
        '--json-output',
        tmpJson,
        arm.bundleId,
        '--',
        ...arm.launchArgs,
      ],
      { stdio: 'pipe', timeout: 15_000 },
    );
    try {
      const parsed = JSON.parse(readFileSync(tmpJson, 'utf8'));
      return parsed?.result?.process?.processIdentifier ?? null;
    } catch {
      return null;
    }
  } finally {
    try {
      unlinkSync(tmpJson);
    } catch {}
  }
}

function launchAndroidArm(serial, arm) {
  const result = execFileSync(
    'adb',
    ['-s', serial, 'shell', 'am', 'start', '-W', '-S', '-n', arm.androidActivity, ...arm.videoLaunchArgs],
    { encoding: 'utf8', timeout: 15_000 },
  );
  if (!/^Status: ok\r?$/m.test(result.trim())) {
    throw new Error(`Android video launch failed for ${arm.androidActivity}: ${result.trim()}`);
  }
}

function ballCount(dev) {
  return (
    recommendedBallsVideoCount(dev.B?.ballsRef, dev.refreshHz) ??
    Math.max(...Object.keys(dev.B?.ballsRef ?? {}).map(Number))
  );
}

/**
 * Merges a video manifest entry into `benchmarks/results/latest.json` under `devices[deviceKey][section].video`.
 */
export function recordVideoInLatestJson(deviceKey, section, videoMeta, jsonPath = LATEST_JSON) {
  const current = JSON.parse(readFileSync(jsonPath, 'utf8'));
  if (!current.devices?.[deviceKey]) {
    throw new Error(`Device "${deviceKey}" not found in ${jsonPath}`);
  }
  current.devices[deviceKey][section] ??= {};
  current.devices[deviceKey][section].video = videoMeta;
  const tmp = `${jsonPath}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(current, null, 2) + '\n', 'utf8');
  renameSync(tmp, jsonPath);
}

/**
 * Composes 4 already-recorded clips (mapped by arm id -> clipPath) for one (deviceKey, section),
 * writes to `docs/public/videos/bench/`, updates `latest.json`, and re-renders docs.
 */
export async function composeSectionFromClips({
  deviceKey,
  section,
  clipsByArmId,
  trimStartsByArmId = {},
  videoCount = undefined,
  jsonPath = process.env.BENCH_LATEST_JSON || LATEST_JSON,
  renderDocs = true,
}) {
  const data = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const dev = data.devices?.[deviceKey];
  if (!dev) throw new Error(`Device "${deviceKey}" missing in ${jsonPath}`);
  const updatedAt = new Date().toISOString().slice(0, 10);
  data.updatedAt = updatedAt;

  let ranked = [];
  let title = '';
  let subtitle = '';
  let alignMode = 'steady';
  let durationSec = 6.0;
  let slowFactor = 1.0;

  const devShort = shortDevice(dev.name);
  if (section === 'A') {
    ranked = rankCoinList(dev.A?.coinlist20hz ?? [], dev.refreshHz);
    title = `A · 20 Hz CoinList — ${devShort} (${dev.refreshHz} Hz)`;
    subtitle = '5,000 coins · continuous 20 Hz live quotes + scroll · ranked #1 → #4';
    alignMode = 'steady';
    durationSec = 6.0;
  } else if (section === 'B') {
    const shownCount = Number(videoCount ?? ballCount(dev));
    ranked = rankBallsCapacity(dev.B?.ballsRef ?? {}, dev.refreshHz);
    title = `B · ${shownCount.toLocaleString('en-US')} Bouncing Balls — ${devShort} (${dev.refreshHz} Hz)`;
    subtitle = `Shared deterministic physics · ${shownCount.toLocaleString('en-US')} native views · ranked by sustained capacity #1 → #4`;
    alignMode = 'steady';
    durationSec = 5.5;
  } else if (section === 'C' || section === 'E') {
    const large20 = section === 'E';
    ranked = large20 ? rankFirstInteraction(dev.E?.large20 ?? []) : rankColdStart(dev.C?.norrow ?? []);
    title = `${large20 ? 'E1 · Large20' : 'C · Norrow Cold Start'} — ${devShort} (${dev.platform === 'ios' ? 'iOS' : 'Android'})`;
    subtitle = large20
      ? '20 screens · Increment tapped at first content · both times measured from launch in separate runs'
      : 'Home Screen → first visible storefront + photos · 0.5× slow-mo synced at launch · ranked #1 → #4';
    alignMode = 'launch';
    durationSec = 2.6;
    slowFactor = 2.0;
  }

  const panels = ranked.map((r, idx) => ({
    id: r.id,
    rank: idx + 1,
    shortName: r.shortName,
    statLine: buildStatLine(section, r, dev.platform),
    clipPath: clipsByArmId[r.id],
    trimStartSec: section === 'E' ? undefined : trimStartsByArmId[r.id],
  }));

  if (
    panels.length !== 4 ||
    new Set(panels.map((p) => p.id)).size !== 4 ||
    panels.some((p) => !p.clipPath || !existsSync(p.clipPath))
  ) {
    throw new Error(`Expected one recording for each of the four ranked arms for ${deviceKey}/${section}`);
  }

  const slug = `${SECTION_SLUG[section]}-${deviceKey}`;
  const videosDir = process.env.BENCH_VIDEOS_DIR || VIDEOS_DIR;
  const outMp4 = resolve(videosDir, `${slug}.mp4`);
  const outPoster = resolve(videosDir, `${slug}-poster.jpg`);

  const composed = await composeFourWayVideo({
    title,
    subtitle,
    updatedAt: data.updatedAt,
    panels,
    outMp4,
    outPoster,
    alignMode,
    platform: dev.platform,
    durationSec,
    fps: alignMode === 'launch' ? 30 : 60,
    slowFactor,
  });

  const videoMeta = {
    src: `/videos/bench/${slug}.mp4`,
    poster: `/videos/bench/${slug}-poster.jpg`,
    updatedAt: data.updatedAt,
    durationSec: composed.durationSec,
    order: composed.order,
    caption:
      alignMode === 'launch'
        ? `4-way side-by-side ${section === 'E' ? 'launch and first tap' : 'cold start'} (0.5× slow-mo, synced at launch, ranked #1 → #4 on ${devShort})`
        : `4-way side-by-side real-time recording (60 fps, ranked #1 → #4 on ${devShort})`,
  };

  recordVideoInLatestJson(deviceKey, section, videoMeta, jsonPath);
  if (renderDocs) {
    renderAll({ check: false, jsonPath });
  }
  return videoMeta;
}

/**
 * Records all 4 arms for one section (`A`, `B`, `C`, or `E`) on a connected physical device,
 * composes the ranked 4-way MP4 + poster, and updates `latest.json` + docs.
 *
 * Called AFTER timed telemetry runs so recording overhead never perturbs measurements.
 */
export async function captureAndComposeSection({
  device,
  section,
  arms,
  videoCount = undefined,
  jsonPath = process.env.BENCH_LATEST_JSON || LATEST_JSON,
  renderDocs = true,
}) {
  let singleWiredDevice = false;
  if (device.platform === 'ios') {
    const support = probeIosRecordingSupport(device.deviceId);
    if (!support.available) throw new Error(support.reason);
    singleWiredDevice = support.singleWiredDevice;
    // Guarantee clean iPhone Home Screen before arm #1 (eliminates any `< PreviousApp` breadcrumb).
    returnIosToHome(device.deviceId);
    await new Promise((r) => setTimeout(r, 600));
  } else {
    checkAndroidApks(arms);
  }

  const rawDir = resolve(REPO, `benchmarks/.cache/raw-clips/${device.deviceKey}/${section}`);
  mkdirSync(rawDir, { recursive: true });
  const clipsByArmId = {};
  const trimStartsByArmId = {};
  const prelaunchWarmupMs = section === 'B' && (videoCount ?? 0) >= 2000 ? 13_000 : 0;
  const fromHome = section === 'C' || section === 'E';
  const recordDuration = fromHome ? 4.2 : prelaunchWarmupMs > 0 ? 7.5 : section === 'B' ? 10.5 : 9.0;

  try {
    for (const arm of arms) {
      const clipPath = join(rawDir, `${arm.id}.mp4`);
      if (device.platform === 'ios') {
        let launchedPid = null;
        if (prelaunchWarmupMs > 0) {
          launchedPid = launchIosArm(device.deviceId, arm);
          await new Promise((r) => setTimeout(r, prelaunchWarmupMs));
        }
        await recordIosClip({
          deviceId: device.deviceId,
          singleWiredDevice,
          outMp4: clipPath,
          durationSec: recordDuration,
          onRecordingReady: async () => {
            if (prelaunchWarmupMs > 0) return;
            if (fromHome) await new Promise((r) => setTimeout(r, 500));
            launchedPid = launchIosArm(device.deviceId, arm);
          },
        });
        clipsByArmId[arm.id] = clipPath;
        if (prelaunchWarmupMs > 0) {
          trimStartsByArmId[arm.id] = 0.5;
        } else if (section === 'B' && arm.id === 'react-native') {
          trimStartsByArmId[arm.id] = 4.2;
        }
        // Terminate foreground app immediately so the phone returns cleanly to the Home Screen before the next arm.
        terminateIosPid(device.deviceId, launchedPid);
        await new Promise((r) => setTimeout(r, 500));
      } else {
        ensureAndroidApkInstalled(device.deviceId, arm);
        try {
          execFileSync('adb', ['-s', device.deviceId, 'shell', 'am', 'force-stop', arm.bundleId], { stdio: 'ignore' });
          execFileSync('adb', ['-s', device.deviceId, 'shell', 'input', 'keyevent', 'KEYCODE_HOME'], {
            stdio: 'ignore',
          });
          await new Promise((r) => setTimeout(r, 500));
        } catch {}
        if (prelaunchWarmupMs > 0) {
          launchAndroidArm(device.deviceId, arm);
          await new Promise((r) => setTimeout(r, prelaunchWarmupMs));
        }
        await recordAndroidClip({
          serial: device.deviceId,
          outMp4: clipPath,
          durationSec: recordDuration,
          onRecordingReady: async () => {
            if (prelaunchWarmupMs > 0) return;
            if (fromHome) await new Promise((r) => setTimeout(r, 500));
            launchAndroidArm(device.deviceId, arm);
          },
        });
        clipsByArmId[arm.id] = clipPath;
        if (prelaunchWarmupMs > 0) {
          trimStartsByArmId[arm.id] = 0.5;
        } else if (section === 'B' && arm.id === 'react-native') {
          trimStartsByArmId[arm.id] = 4.2;
        }
        try {
          execFileSync('adb', ['-s', device.deviceId, 'shell', 'am', 'force-stop', arm.bundleId], { stdio: 'ignore' });
          execFileSync('adb', ['-s', device.deviceId, 'shell', 'input', 'keyevent', 'KEYCODE_HOME'], {
            stdio: 'ignore',
          });
          await new Promise((r) => setTimeout(r, 400));
        } catch {}
      }
    }

    const meta = await composeSectionFromClips({
      deviceKey: device.deviceKey,
      section,
      clipsByArmId,
      trimStartsByArmId,
      videoCount,
      jsonPath,
      renderDocs,
    });
    console.log(`[bench:video] composed ${meta.src} (${meta.durationSec}s, order: ${meta.order.join(' > ')})`);
    return meta;
  } finally {
    rmSync(rawDir, { recursive: true, force: true });
  }
}

// CLI entrypoint: `pnpm bench:video [--target ios|android] [--only a,b,c,e] [--deploy] [--compose-manifest <json>]`
async function cli() {
  const argv = process.argv.slice(2);
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const doDeploy = argv.includes('--deploy');
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`Usage: pnpm bench:video [options]

Options:
  --target <ios|android>          Target platform (default: auto-detect connected iOS & Android)
  --only <a,b,c,e>                Sections to record (default: a,b,c,e). Use e for Large20.
  --deploy                        Deploy updated docs + videos to bake-native.com after composing
  --compose-manifest <file.json>  Compose directly from pre-recorded clips JSON
                                  ({ deviceKey, section, clipsByArmId, trimStartsByArmId? })
`);
    process.exit(0);
  }

  const manifestPath = opt('--compose-manifest');
  if (manifestPath) {
    const m = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
    const items = Array.isArray(m) ? m : [m];
    for (const item of items) {
      const meta = await composeSectionFromClips({
        deviceKey: item.deviceKey,
        section: item.section,
        clipsByArmId: item.clipsByArmId,
        trimStartsByArmId: item.trimStartsByArmId ?? {},
        renderDocs: false,
      });
      console.log(`[bench:video] composed ${meta.src} (${meta.durationSec}s)`);
    }
    renderAll({ check: false });
    console.log('[bench:video] synced latest.json -> README.md, comparison.mdx, docs/src/data/benchmarks.json');
  } else {
    const target = opt('--target');
    if (target && target !== 'ios' && target !== 'android') throw new Error(`Unknown target: ${target}`);
    const sections = (opt('--only') ?? 'a,b,c,e').toUpperCase().split(',');
    if (sections.some((section) => !(section in SECTION_SLUG))) throw new Error('Use --only a,b,c,e');

    const data = JSON.parse(readFileSync(LATEST_JSON, 'utf8'));
    const devices = detectConnectedDevices().filter((device) => !target || device.platform === target);
    if (!devices.length) throw new Error('No matching physical benchmark device connected.');
    for (const device of devices) {
      const dev = data.devices?.[device.deviceKey];
      if (!dev) throw new Error(`No measurements for ${device.name}. Run pnpm bench:run first.`);
      for (const section of sections) {
        const count = section === 'B' ? ballCount(dev) : undefined;
        const arms =
          device.platform === 'android'
            ? androidArms(section, count)
            : section === 'B'
              ? IOS_ARMS.ballsRef(count)
              : section === 'A'
                ? IOS_ARMS.coinlist20hz
                : section === 'E'
                  ? IOS_ARMS.large20
                  : IOS_ARMS.coldNorrow;
        await captureAndComposeSection({ device, section, arms, videoCount: count, renderDocs: false });
      }
    }
    renderAll({ check: false });
    console.log('[bench:video] synced latest.json -> README.md, comparison.mdx, docs/src/data/benchmarks.json');
  }

  if (doDeploy) {
    console.log('[bench:video] deploying updated docs to bake-native.com...');
    execFileSync(process.execPath, [process.env.npm_execpath, '--filter', '@bake-native/docs', 'run', 'deploy'], {
      cwd: REPO,
      stdio: 'inherit',
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
