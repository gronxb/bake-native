import { execFile, spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import type { DevOptions } from '../../cli/dev.js';
import type { DevRunner, DevTiming, EmitFn } from '../dev-native-session.ts';
import { adbDevices, pickAndroid } from '../devices.ts';
import { androidLauncher, androidTool } from '../mobile-android.ts';
import { pushAndroidDevBundle } from '../mobile-dev.ts';
import { createShownWatch, eachLine } from './shown-watch.ts';
import type { ShownWatch } from './types.ts';

const run = promisify(execFile);

/** Validates an Android application package name passed via `--package`. */
export function isValidAndroidPackageName(pkg: string): boolean {
  return /^[A-Za-z0-9_.]+$/.test(pkg);
}

/** Extracts the message from an `E/AndroidRuntime(pid): ...` logcat line, or null if not one. */
export function stripAndroidRuntimePrefix(line: string): string | null {
  if (!/^E\/AndroidRuntime/.test(line)) return null;
  return line.replace(/^E\/AndroidRuntime\(\s*\d+\):\s?/, '');
}

/** Builds the `adb shell am start ...` arguments for launching a build on Android. */
export function buildAndroidAmStartArgs(
  component: string,
  deviceDir: string,
  address: string | undefined,
  buildName: string,
): string[] {
  return [
    'shell',
    'am',
    'start',
    '-S',
    '-n',
    component,
    '--es',
    'bake_bundle',
    deviceDir,
    ...(address ? ['--es', 'bake_dev_server', address, '--ei', 'bake_dev_build', buildName] : []),
  ];
}

export async function androidRunner(opts: DevOptions, emit: EmitFn, port: number | undefined): Promise<DevRunner> {
  const adbExe = androidTool('adb');
  const serial = pickAndroid(
    adbDevices((await run(adbExe, ['devices'])).stdout),
    opts.serial ?? process.env.ANDROID_SERIAL,
  );
  const adb = (...args: string[]) => run(adbExe, ['-s', serial, ...args], { maxBuffer: 64 << 20 });
  const pkg = opts.package;
  if (!isValidAndroidPackageName(pkg)) throw new Error(`--package ${pkg} is not a package name`);
  const component = await androidLauncher(pkg, async (...args) => (await adb(...args)).stdout).catch(() => undefined);
  if (!component)
    throw new Error(
      `${pkg} is not installed on ${serial} (or has no launcher Activity): install a debug build whose Activity calls BakeNativeDev (\`pnpm android\`), or pass --package <name>`,
    );
  try {
    await adb('shell', 'run-as', pkg, 'true');
  } catch {
    throw new Error(`${pkg} on ${serial} is not debuggable (run-as fails): bake dev needs a debug build`);
  }
  emit({ event: 'notice', message: `android  ${component} on ${serial}` });
  // The device reaches bake dev's control server through its own loopback port.
  let address: string | undefined;
  if (port)
    try {
      await adb('reverse', '--no-rebind', `tcp:${port}`, `tcp:${port}`);
      address = `127.0.0.1:${port}`;
    } catch (e: any) {
      emit({
        event: 'notice',
        message: `android  adb reverse failed (${(e.stderr || e.message).trim()}): the app is restarted on every build`,
      });
    }

  // One logcat for the session, from now on: the BakeNativeDev lines and crashes.
  const logcat = spawn(
    adbExe,
    ['-s', serial, 'logcat', '-T', '1', '-v', 'brief', 'BakeNativeDev:I', 'AndroidRuntime:E', '*:S'],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  let watch: ShownWatch | null = null;
  eachLine(logcat.stdout, (l) => {
    if (watch?.line(l)) return;
    const runtimeLine = stripAndroidRuntimePrefix(l);
    if (runtimeLine !== null) emit({ event: 'log', target: 'android', line: runtimeLine });
  });

  // The app opens files in its own data directory: each build is pushed to /data/local/tmp and
  // copied in as the app (run-as), under files/bake-dev/<build>.
  let previous: string | null = null;
  let gen = 0;
  /** Copies the build in `dir` into the app's files. Returns its directory on the device, or null. */
  const push = async (dir: string, build: number): Promise<string | null> => {
    try {
      return await pushAndroidDevBundle(adb, pkg, dir, build);
    } catch (e: any) {
      emit({
        event: 'notice',
        message: `android  could not copy build ${build} to ${serial}: ${(e.stderr || e.message).trim()}`,
      });
      return null;
    }
  };
  /** The build `name` is the one the app has open: the one before it goes from the device. */
  const opened = (name: string) => {
    if (previous && previous !== name)
      adb('shell', 'run-as', pkg, 'rm', '-r', `files/bake-dev/${previous}`).catch(() => {});
    previous = name;
  };

  return {
    async load(dir: string, timing: DevTiming) {
      const g = ++gen;
      watch?.cancel();
      const name = String(timing.build);
      const startAt = performance.now();
      const deviceDir = await push(dir, timing.build);
      if (!deviceDir || g !== gen) return false;
      const pushMs = performance.now() - startAt;
      const w = (watch = createShownWatch('android', dir, timing, startAt, emit, {
        restart: 'push + restart',
        deviceDir,
        event: { serial, pushMs },
      }));
      try {
        await adb(...buildAndroidAmStartArgs(component, deviceDir, address, name));
      } catch (e: any) {
        emit({ event: 'notice', message: `android  am start failed: ${(e.stderr || e.message).trim()}` });
        w.cancel();
      }
      const ok = await w.promise;
      // The previous build is no longer open: drop it from the device.
      if (ok) opened(name);
      return ok;
    },
    // A connected host loads the pushed build in the running Activity.
    async place(dir: string, timing: DevTiming) {
      const name = String(timing.build);
      const deviceDir = await push(dir, timing.build);
      // The reload that follows opens it (a failed one is followed by a restart on the same build).
      if (deviceDir) opened(name);
      return deviceDir;
    },
    shown: (build, phase, appMs) => watch?.shown(build, phase, appMs),
    async close() {
      watch?.cancel();
      logcat.kill();
      if (address) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {});
    },
  };
}
