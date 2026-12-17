import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import type { DevOptions } from '../../cli/dev.js';
import type { DevRunner, DevTiming, EmitFn } from '../dev-native-session.ts';
import { pickSimulator } from '../devices.ts';
import { iosDeviceReload } from '../mobile-dev.ts';
import { consumeLines, createShownWatch } from './shown-watch.ts';
import type { ShownWatch } from './types.ts';

const run = promisify(execFile);

/** Builds the `SIMCTL_CHILD_*` environment passed to `xcrun simctl launch`. */
export function buildSimctlLaunchEnv(
  baseEnv: NodeJS.ProcessEnv,
  dir: string,
  address: string | undefined,
  build: number,
): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    SIMCTL_CHILD_BAKE_BUNDLE: resolve(dir),
    // The simulator shares the Mac's loopback interface.
    ...(address && {
      SIMCTL_CHILD_BAKE_DEV_SERVER: address,
      SIMCTL_CHILD_BAKE_DEV_BUILD: String(build),
    }),
  };
}

/** Consumes any newly appended bytes from a polled simulator log file. */
export function consumeLogTail(
  text: string,
  offset: number,
  rest: string,
): { lines: string[]; offset: number; rest: string } {
  if (text.length <= offset) return { lines: [], offset, rest };
  const consumed = consumeLines(rest, text.slice(offset));
  return { lines: consumed.lines, offset: text.length, rest: consumed.rest };
}

export async function iosRunner(opts: DevOptions, emit: EmitFn, address: string | undefined): Promise<DevRunner> {
  if (process.platform !== 'darwin') throw new Error('bake dev --target ios runs on macOS (the iOS simulator)');
  if (opts.iosDevice) {
    const reload = iosDeviceReload(opts.iosDevice, opts.bundleId, (...args) => run('xcrun', ['devicectl', ...args]));
    emit({ event: 'notice', message: `ios      ${opts.bundleId} on ${opts.iosDevice} (relaunch on save)` });
    return {
      async load(dir, timing) {
        try {
          await reload(dir);
          emit({ event: 'launch', target: 'ios', build: timing.build, device: opts.iosDevice });
          return true;
        } catch (e: any) {
          emit({ event: 'notice', message: `ios      devicectl failed: ${(e.stderr || e.message).trim()}` });
          return false;
        }
      },
      async close() {},
    };
  }
  const simctl = (...args: string[]) => run('xcrun', ['simctl', ...args], { maxBuffer: 64 << 20 });
  const sim = pickSimulator(JSON.parse((await simctl('list', 'devices', '-j')).stdout).devices, opts.udid);
  const id = opts.bundleId;
  if (opts.iosHost) {
    const t0 = performance.now();
    await simctl('install', sim.udid, opts.iosHost);
    emit({ event: 'notice', message: `ios      installed ${opts.iosHost} (${Math.round(performance.now() - t0)} ms)` });
  }
  // The app's stderr goes to a file in its data container (the simulator writes there; it may not
  // be allowed to write in the project).
  let data: string;
  try {
    data = (await simctl('get_app_container', sim.udid, id, 'data')).stdout.trim();
  } catch {
    throw new Error(
      `${id} is not installed on ${sim.name} (${sim.udid}): pass --ios-host <App.app> (a debug simulator build whose host calls BakeNativeDev), or --bundle-id <id>`,
    );
  }
  const logs = join(data, 'tmp/bake-dev');
  rmSync(logs, { recursive: true, force: true });
  mkdirSync(logs, { recursive: true });
  emit({ event: 'notice', message: `ios      ${id} on ${sim.name} (${sim.runtime}, ${sim.udid})` });
  let gen = 0;
  let watch: ShownWatch | null = null;
  let poll: ReturnType<typeof setInterval> | undefined;

  return {
    async load(dir: string, timing: DevTiming) {
      const g = ++gen;
      watch?.cancel();
      clearInterval(poll);
      if (g > 1) rmSync(join(logs, `${g - 1}.log`), { force: true });
      const log = join(logs, `${g}.log`);
      const startAt = performance.now();
      const w = (watch = createShownWatch('ios', dir, timing, startAt, emit, {
        restart: 'relaunch',
        event: { udid: sim.udid },
      }));
      try {
        await run(
          'xcrun',
          ['simctl', 'launch', '--terminate-running-process', `--stderr=${log}`, `--stdout=${log}`, sim.udid, id],
          { env: buildSimctlLaunchEnv(process.env, dir, address, timing.build) },
        );
      } catch (e: any) {
        emit({ event: 'notice', message: `ios      simctl launch failed: ${(e.stderr || e.message).trim()}` });
        w.cancel();
        return w.promise;
      }
      // The app's stderr goes to `log`: read what is new every few ms.
      let offset = 0;
      let rest = '';
      poll = setInterval(() => {
        if (g !== gen || w.done) {
          clearInterval(poll);
          return;
        }
        let text: string;
        try {
          text = readFileSync(log, 'utf8');
        } catch {
          return;
        }
        const consumed = consumeLogTail(text, offset, rest);
        offset = consumed.offset;
        rest = consumed.rest;
        for (const l of consumed.lines) w.line(l);
      }, 5);
      return w.promise;
    },
    shown: (build, phase, appMs) => watch?.shown(build, phase, appMs),
    async close() {
      watch?.cancel();
      clearInterval(poll);
    },
  };
}
