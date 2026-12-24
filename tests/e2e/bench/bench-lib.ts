import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { round2 } from '../../../benchmarks/trials.ts';
import { NITRO_VERSION } from '../../../benchmarks/nitro-version.ts';
import type { ConnectedBenchDevice } from './device-detect.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../../..');
export const LATEST_JSON_PATH = resolve(REPO_ROOT, 'benchmarks/results/latest.json');
export const TRACES_DIR_PATH = resolve(REPO_ROOT, 'benchmarks/results/traces');

let cachedCommitSha: string | null | undefined;
export function currentCommitSha(): string | undefined {
  if (cachedCommitSha !== undefined) return cachedCommitSha ?? undefined;
  try {
    cachedCommitSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    cachedCommitSha = null;
  }
  return cachedCommitSha ?? undefined;
}

export function resolveTracesDir(): string {
  return resolve(process.env.BENCH_TRACES_DIR || TRACES_DIR_PATH);
}

export interface BenchArmSpec {
  id: string;
  name: string;
  shortName: string;
  bundleId: string;
  /** Extra launch args passed after `--` on iOS `devicectl` or extras on Android `am start`. */
  launchArgs: string[];
  /** True for BakeNative arms that also emit `BAKE_IOS_HYDRATED` / `BENCH_HYDRATED`. */
  isBakeNative?: boolean;
  androidActivity?: string;
  apkPath?: string;
  /** Optional video-only Android launch extras (shorter warmup / longer window). */
  videoLaunchArgs?: string[];
}

export function parseKeyValues(line: string | null | undefined): Record<string, string> {
  if (!line) return {};
  const out: Record<string, string> = {};
  // Capture rateText separately first since values like "64 rAF/s" contain spaces.
  const rateMatch = line.match(/\brateText=(.+?)(?:\s+[a-zA-Z0-9_]+=|$)/);
  for (const m of line.matchAll(/(\w+)=([^\s]+)/g)) {
    out[m[1]] = m[2];
  }
  if (rateMatch) {
    out.rateText = rateMatch[1].trim();
  }
  return out;
}

export type BenchMarker = 'cold' | 'hydrated' | 'scroll' | 'balls' | 'interaction' | 'trace';

export interface LaunchCapture {
  coldLine: string | null;
  hydratedLine: string | null;
  scrollLine: string | null;
  ballsLine: string | null;
  interactionLine: string | null;
  traceLine: string | null;
  amStartTotalTimeMs?: number;
  pssMb?: number;
  rawLines: string[];
}

/**
 * Launches an arm cleanly on a wired physical iPhone via `xcrun devicectl` and waits
 * until the required telemetry markers print to stdout (or timeoutMs expires).
 */
export async function launchIosAndCapture(options: {
  device: string;
  bundleId: string;
  args: string[];
  waitFor: BenchMarker[];
  timeoutMs?: number;
}): Promise<LaunchCapture> {
  const { device, bundleId, args, waitFor, timeoutMs = 20000 } = options;
  const cmdArgs = [
    'devicectl',
    'device',
    'process',
    'launch',
    '--device',
    device,
    '--terminate-existing',
    '--console',
    bundleId,
    ...(args.length ? ['--', ...args] : []),
  ];

  return await new Promise<LaunchCapture>((resolveCapture, rejectCapture) => {
    const child = spawn('xcrun', cmdArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    const result: LaunchCapture = {
      coldLine: null,
      hydratedLine: null,
      scrollLine: null,
      ballsLine: null,
      interactionLine: null,
      traceLine: null,
      rawLines: [],
    };
    let buf = '';
    let settled = false;

    // devicectl forwards SIGTERM to the phone. Killing the console first can leave
    // the app animating for the entire cooldown between trials.
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const deadline = setTimeout(() => {
        child.kill('SIGKILL');
        rejectCapture(new Error(`devicectl did not finish terminating ${bundleId}`));
      }, 5000);
      child.once('close', () => {
        clearTimeout(deadline);
        resolveCapture(result);
      });
      child.kill('SIGTERM');
    };

    const isSatisfied = () =>
      waitFor.every((marker) => {
        if (marker === 'cold') return result.coldLine !== null;
        if (marker === 'hydrated') return result.hydratedLine !== null;
        if (marker === 'scroll') return result.scrollLine !== null;
        if (marker === 'balls') return result.ballsLine !== null;
        if (marker === 'interaction') return result.interactionLine !== null;
        if (marker === 'trace') return result.traceLine !== null;
        return true;
      });

    const onChunk = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.includes('BAKE_IOS_')) {
          result.rawLines.push(line);
          if (line.includes('BAKE_IOS_COLD') && !result.coldLine) result.coldLine = line;
          if (line.includes('BAKE_IOS_HYDRATED') && !result.hydratedLine) result.hydratedLine = line;
          if (line.includes('BAKE_IOS_SCROLL') && !result.scrollLine) result.scrollLine = line;
          if (line.includes('BAKE_IOS_BALLS') && !result.ballsLine) result.ballsLine = line;
          if (line.includes('BAKE_IOS_INTERACTION') && !result.interactionLine) result.interactionLine = line;
          if (line.includes('BAKE_IOS_TRACE') && !result.traceLine) result.traceLine = line;
          if (isSatisfied()) {
            done();
            return;
          }
        }
        nl = buf.indexOf('\n');
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectCapture(err);
      }
    });
    child.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveCapture(result);
    });

    const timer = setTimeout(done, timeoutMs);
  });
}

/**
 * Launches an arm cleanly on a connected Android phone via `adb` (`am force-stop` + `am start -W`)
 * and captures `BENCH_A18` (`BENCH_SCROLL` / `BENCH_BALLS` / `BENCH_COLD` / `BENCH_HYDRATED`)
 * telemetry from `logcat` plus `dumpsys meminfo` Total PSS.
 */
export async function launchAndroidAndCapture(options: {
  serial: string;
  pkg: string;
  activity: string;
  extras: string[];
  waitFor: BenchMarker[];
  timeoutMs?: number;
}): Promise<LaunchCapture> {
  const { serial, pkg, activity, extras, waitFor, timeoutMs = 25000 } = options;
  execFileSync('adb', ['-s', serial, 'shell', 'am', 'force-stop', pkg], { stdio: 'ignore' });
  const labelIndex = extras.indexOf('bench_label') + 1;
  const label = `${extras[labelIndex]}-${randomUUID()}`;
  const launchExtras = extras.map((arg, i) => (i === labelIndex ? label : arg));

  const component = activity.includes('/') ? activity : `${pkg}/${activity}`;
  const startOut = execFileSync('adb', ['-s', serial, 'shell', 'am', 'start', '-W', '-n', component, ...launchExtras], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15000,
  });
  if (!/^Status: ok\r?$/m.test(startOut.trim()))
    throw new Error(`Android launch failed for ${component}: ${startOut.trim()}`);
  const totalTimeMatch = startOut.match(/TotalTime:\s*(\d+)/);
  const amStartTotalTimeMs = totalTimeMatch ? Number(totalTimeMatch[1]) : undefined;

  return await new Promise<LaunchCapture>((resolveCapture, rejectCapture) => {
    const child = spawn('adb', ['-s', serial, 'logcat', '-v', 'raw', '-s', 'BENCH_A18:I'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const result: LaunchCapture = {
      coldLine: null,
      hydratedLine: null,
      scrollLine: null,
      ballsLine: null,
      interactionLine: null,
      traceLine: null,
      amStartTotalTimeMs,
      rawLines: [],
    };
    let buf = '';
    let settled = false;

    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {}
      try {
        const memOut = execFileSync('adb', ['-s', serial, 'shell', 'dumpsys', 'meminfo', pkg], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 5000,
        });
        const pssMatch = memOut.match(/TOTAL PSS:\s+(\d+)/);
        if (pssMatch) result.pssMb = round2(Number(pssMatch[1]) / 1024);
      } catch {}
      resolveCapture(result);
    };

    const isSatisfied = () =>
      waitFor.every((marker) => {
        if (marker === 'cold') return result.coldLine !== null;
        if (marker === 'hydrated') return result.hydratedLine !== null;
        if (marker === 'scroll') return result.scrollLine !== null;
        if (marker === 'balls') return result.ballsLine !== null;
        if (marker === 'interaction') return result.interactionLine !== null;
        if (marker === 'trace') return result.traceLine !== null;
        return true;
      });

    const onChunk = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.includes(`label=${label} `)) {
          result.rawLines.push(line);
          if (line.startsWith('BENCH_COLD ') && !result.coldLine) {
            result.coldLine = line;
          }
          if (line.startsWith('BENCH_HYDRATED ') && !result.hydratedLine) {
            result.hydratedLine = line;
          }
          if (line.startsWith('BENCH_SCROLL ') && !result.scrollLine) {
            result.scrollLine = line;
          }
          if (line.startsWith('BENCH_BALLS ') && !result.ballsLine) {
            result.ballsLine = line;
          }
          if (line.startsWith('BENCH_INTERACTION ') && !result.interactionLine) {
            result.interactionLine = line;
          }
          if (line.startsWith('BENCH_TRACE ') && !result.traceLine) {
            result.traceLine = line;
          }
          if (isSatisfied()) {
            done();
            return;
          }
        }
        nl = buf.indexOf('\n');
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectCapture(err);
      }
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectCapture(new Error(`adb logcat exited (${code}) before ${component} emitted ${waitFor.join(', ')}`));
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      rejectCapture(
        new Error(`Timed out waiting for ${waitFor.join(', ')} from ${component}: ${result.rawLines.join('\n')}`),
      );
    }, timeoutMs);
  });
}

/**
 * Atomically merges one device/variable slice into `benchmarks/results/latest.json`
 * so partial runs (`--target ios --grep "C:"`) preserve other devices/sections
 * and automatically record the connected device's hardware metadata.
 */
export function mergeBenchmarkSlice(
  device: ConnectedBenchDevice,
  section: 'A' | 'B' | 'C' | 'D' | 'E',
  workloadKey: string,
  payload: unknown,
): void {
  const jsonPath = process.env.BENCH_LATEST_JSON || LATEST_JSON_PATH;
  const current = existsSync(jsonPath)
    ? JSON.parse(readFileSync(jsonPath, 'utf8'))
    : { schemaVersion: 1, updatedAt: new Date().toISOString().slice(0, 10), devices: {}, desktop: [] };

  current.updatedAt = new Date().toISOString().slice(0, 10);
  current.devices ??= {};
  const existing = current.devices[device.deviceKey] ?? {};
  current.devices[device.deviceKey] = {
    ...existing,
    platform: device.platform,
    targetKey: device.platform,
    name: device.name,
    model: device.model,
    os: device.os,
    refreshHz: device.refreshHz,
  };
  current.devices[device.deviceKey][section] ??= {};
  const result = current.devices[device.deviceKey][section];
  result[workloadKey] = payload;
  if (section !== 'D') delete result.video;

  mkdirSync(dirname(jsonPath), { recursive: true });
  const tmpPath = `${jsonPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(current, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, jsonPath);
}

/** Default physical iPhone 12 benchmark arm definitions (override via env for custom bundle IDs). */
export const IOS_ARMS = {
  /** CoinList as it is, and with a see-through border and `overflow: hidden` on each row. */
  coinlist20hzRows: ['octane', 'react'].flatMap((renderer) =>
    ['', '-clip'].map((row) => ({
      id: `bakenative-${renderer}${row}`,
      name: `Bake Native (${renderer}${row})`,
      shortName: `Bake Native (${renderer}${row})`,
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        `${renderer}-coinlist20hz${row}`,
        '-BenchMode',
        'coinlist',
        '-BenchLabel',
        `bn-${renderer}-coin${row}`,
      ],
      isBakeNative: true,
    })),
  ) satisfies BenchArmSpec[],

  coinlist20hz: [
    {
      id: 'bakenative-octane',
      name: 'Bake Native (Octane + `BakeRecyclerList`)',
      shortName: 'Bake Native (Octane)',
      bundleId: 'com.bakenative.bench',
      launchArgs: ['-BenchBundle', 'octane-coinlist20hz', '-BenchMode', 'coinlist', '-BenchLabel', 'bn-octane-coin'],
      isBakeNative: true,
    },
    {
      id: 'bakenative-react',
      name: 'Bake Native (React + `BakeRecyclerList`)',
      shortName: 'Bake Native (React)',
      bundleId: 'com.bakenative.bench',
      launchArgs: ['-BenchBundle', 'react-coinlist20hz', '-BenchMode', 'coinlist', '-BenchLabel', 'bn-react-coin'],
      isBakeNative: true,
    },
    {
      id: 'nitro-ui',
      name: `Nitro UI (\`${NITRO_VERSION}\`, Static Hermes + \`List\`)`,
      shortName: 'Nitro UI (List)',
      bundleId: 'com.bakenative.bench.nitro.coinlist20hz',
      launchArgs: ['-BenchMode', 'coinlist', '-BenchLabel', 'nitro-coin'],
    },
    {
      id: 'react-native',
      name: 'React Native (`0.88.1`, Fabric + `LegendList` + `react-native-svg`)',
      shortName: 'RN + LegendList',
      bundleId: 'dev.agentdevice.repro.edgeswipe',
      launchArgs: ['-BenchMode', 'coinlist', '-BenchLabel', 'rn-coin'],
    },
  ] satisfies BenchArmSpec[],

  ballsRef: (count: number): BenchArmSpec[] => [
    {
      id: 'bakenative-octane',
      name: 'Bake Native (Octane + `ViewRef.setTransform`)',
      shortName: 'Bake Native (Octane)',
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        'octane-balls-ref',
        '-BenchMode',
        'balls',
        '-BenchCount',
        String(count),
        '-BenchLabel',
        `bn-octane-balls-${count}`,
      ],
      isBakeNative: true,
    },
    {
      id: 'bakenative-react',
      name: 'Bake Native (React + `ViewRef.setTransform`)',
      shortName: 'Bake Native (React)',
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        'react-balls-ref',
        '-BenchMode',
        'balls',
        '-BenchCount',
        String(count),
        '-BenchLabel',
        `bn-react-balls-${count}`,
      ],
      isBakeNative: true,
    },
    {
      id: 'nitro-ui',
      name: `Nitro UI (\`${NITRO_VERSION}\`, Static Hermes + \`ViewRef.setTranslation\`)`,
      shortName: 'Nitro UI (ViewRef)',
      bundleId: 'com.bakenative.bench.nitro.balls',
      launchArgs: ['-BenchMode', 'balls', '-BenchCount', String(count), '-BenchLabel', `nitro-balls-${count}`],
    },
    {
      id: 'react-native',
      name: 'React Native (`0.88.1`, Fabric + `Reanimated`)',
      shortName: 'RN + Reanimated',
      bundleId: 'dev.agentdevice.repro.edgeswipe',
      launchArgs: ['-BenchMode', 'balls-ref', '-BenchCount', String(count), '-BenchLabel', `rn-balls-${count}`],
    },
  ],

  coldNorrow: [
    {
      id: 'bakenative-octane',
      name: 'Bake Native (Octane, pre-baked snapshot)',
      shortName: 'Bake Native (Octane)',
      bundleId: 'com.bakenative.bench',
      launchArgs: ['-BenchBundle', 'octane-norrow', '-BenchMode', 'cold-norrow', '-BenchLabel', 'bn-octane-norrow'],
      isBakeNative: true,
    },
    {
      id: 'bakenative-react',
      name: 'Bake Native (React, pre-baked snapshot)',
      shortName: 'Bake Native (React)',
      bundleId: 'com.bakenative.bench',
      launchArgs: ['-BenchBundle', 'react-norrow', '-BenchMode', 'cold-norrow', '-BenchLabel', 'bn-react-norrow'],
      isBakeNative: true,
    },
    {
      id: 'nitro-ui',
      name: `Nitro UI (\`${NITRO_VERSION}\`, Static Hermes)`,
      shortName: 'Nitro UI (Static Hermes)',
      bundleId: 'com.bakenative.bench.nitro.norrow',
      launchArgs: ['-BenchMode', 'cold-norrow', '-BenchLabel', 'nitro-norrow'],
    },
    {
      id: 'react-native',
      name: 'React Native (`0.88.1`, Fabric)',
      shortName: 'RN (Fabric)',
      bundleId: 'dev.agentdevice.repro.edgeswipe',
      launchArgs: ['-BenchMode', 'cold-norrow', '-BenchLabel', 'rn-norrow'],
    },
  ] satisfies BenchArmSpec[],

  firstInteraction: (tapDelayMs: number): BenchArmSpec[] => [
    {
      id: 'bakenative-octane',
      name: 'Bake Native (Octane, pre-baked + pre-Hermes event replay)',
      shortName: 'Bake Native (Octane)',
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        'octane-norrow',
        '-BenchMode',
        'first-interaction',
        '-BenchTapDelayMs',
        String(tapDelayMs),
        '-BenchLabel',
        `bn-octane-inter-${tapDelayMs}`,
      ],
      isBakeNative: true,
    },
    {
      id: 'bakenative-react',
      name: 'Bake Native (React, pre-baked + pre-Hermes event replay)',
      shortName: 'Bake Native (React)',
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        'react-norrow',
        '-BenchMode',
        'first-interaction',
        '-BenchTapDelayMs',
        String(tapDelayMs),
        '-BenchLabel',
        `bn-react-inter-${tapDelayMs}`,
      ],
      isBakeNative: true,
    },
    {
      id: 'nitro-ui',
      name: `Nitro UI (\`${NITRO_VERSION}\`, Static Hermes)`,
      shortName: 'Nitro UI (Static Hermes)',
      bundleId: 'com.bakenative.bench.nitro.norrow',
      launchArgs: [
        '-BenchMode',
        'first-interaction',
        '-BenchTapDelayMs',
        String(tapDelayMs),
        '-BenchLabel',
        `nitro-inter-${tapDelayMs}`,
      ],
    },
    {
      id: 'react-native',
      name: 'React Native (`0.88.1`, Fabric)',
      shortName: 'RN (Fabric)',
      bundleId: 'dev.agentdevice.repro.edgeswipe',
      launchArgs: [
        '-BenchMode',
        'first-interaction',
        '-BenchTapDelayMs',
        String(tapDelayMs),
        '-BenchLabel',
        `rn-inter-${tapDelayMs}`,
      ],
    },
  ],

  large20: [
    {
      id: 'bakenative-octane',
      name: 'Bake Native (Octane, Resumable QRL + pre-baked)',
      shortName: 'Bake Native (Octane QRL)',
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        'octane-large20-resumable',
        '-BenchMode',
        'large20',
        '-BenchTapDelayMs',
        '0',
        '-BenchLabel',
        'bn-octane-large20',
      ],
      isBakeNative: true,
    },
    {
      id: 'bakenative-react',
      name: 'Bake Native (React, Resumable Idle + pre-baked)',
      shortName: 'Bake Native (React Resumable)',
      bundleId: 'com.bakenative.bench',
      launchArgs: [
        '-BenchBundle',
        'react-large20-resumable',
        '-BenchMode',
        'large20',
        '-BenchTapDelayMs',
        '0',
        '-BenchLabel',
        'bn-react-large20',
      ],
      isBakeNative: true,
    },
    {
      id: 'nitro-ui',
      name: `Nitro UI (\`${NITRO_VERSION}\`, Static Hermes, 20 screens)`,
      shortName: 'Nitro UI (Static Hermes)',
      bundleId: 'com.bakenative.bench.nitro.large20',
      launchArgs: ['-BenchMode', 'large20', '-BenchTapDelayMs', '0', '-BenchLabel', 'nitro-large20'],
    },
    {
      id: 'react-native',
      name: 'React Native (`0.88.1`, Fabric + Hermes, 20 screens)',
      shortName: 'RN (Fabric)',
      bundleId: 'com.bakenative.bench.rn.large20',
      launchArgs: ['-BenchMode', 'large20', '-BenchTapDelayMs', '0', '-BenchLabel', 'rn-large20'],
    },
  ] satisfies BenchArmSpec[],
};
