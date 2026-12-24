import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ANDROID_ABI_NAMES } from '@bake-native/codegen';
import { adbDevices } from './devices.ts';
import type { MobileDevice } from './mobile-selection.ts';
import type { execTool } from './tool-run.ts';

export function androidSdk(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  return (
    env.ANDROID_HOME ||
    env.ANDROID_SDK_ROOT ||
    (platform === 'win32'
      ? join(env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'Android/Sdk')
      : join(env.HOME || homedir(), platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk'))
  );
}

export function androidTool(name: 'adb' | 'emulator') {
  const file = join(
    androidSdk(),
    name === 'adb' ? 'platform-tools' : 'emulator',
    process.platform === 'win32' ? name + '.exe' : name,
  );
  return existsSync(file) ? file : name;
}

export async function androidLauncher(pkg: string, adb: (...args: string[]) => string | Promise<string>) {
  const output = await adb(
    'shell',
    'cmd',
    'package',
    'resolve-activity',
    '--brief',
    '-c',
    'android.intent.category.LAUNCHER',
    pkg,
  );
  const component = output.trim().split('\n').at(-1)?.trim();
  // adb shell interprets the component again when launching the activity.
  return component?.startsWith(pkg + '/') && /^[a-zA-Z0-9_.]+\/[a-zA-Z0-9_.]+$/.test(component) ? component : undefined;
}

function avdName(run: typeof execTool, serial: string) {
  try {
    const [name] = run(androidTool('adb'), ['-s', serial, 'emu', 'avd', 'name'], { timeoutSec: 5 })
      .trim()
      .split(/\r?\n/);
    if (name && name !== 'OK' && !name.startsWith('KO:')) return name;
  } catch {
    // The emulator console may not yet be reachable during startup.
  }
  return undefined;
}

// adb reuses emulator serials. A build may take long enough for a different
// AVD to claim the same port, so recheck the identity before installation.
export function verifyEmulator(device: MobileDevice, run: typeof execTool) {
  if (device.kind === 'emulator' && device.name !== device.id && avdName(run, device.id) !== device.name)
    throw new Error(`Cannot confirm ${device.name} is still running on ${device.id}. Check bake devices android.`);
}

export function attachedAndroid(run: typeof execTool): MobileDevice[] {
  const output = run(androidTool('adb'), ['devices', '-l'], { timeoutSec: 20 });
  const models = new Map(
    Array.from(output.matchAll(/^(\S+)[\t ]+device[\t ]+.*?\bmodel:(\S+)/gm), ([, id, model]) => [
      id,
      model.replaceAll('_', ' '),
    ]),
  );
  return adbDevices(output).map(({ serial, state }) => {
    const emulator = /^emulator-\d+$/.test(serial);
    return {
      target: 'android',
      kind: emulator ? 'emulator' : 'device',
      id: serial,
      name: (emulator ? avdName(run, serial) : models.get(serial)) ?? serial,
      state: state === 'device' ? (emulator ? 'booted' : 'connected') : state,
    };
  });
}

export function stoppedEmulators(run: typeof execTool, attached: MobileDevice[]): MobileDevice[] {
  const running = new Set(attached.filter((d) => d.kind === 'emulator').map((d) => d.name));
  const names = run(androidTool('emulator'), ['-list-avds'], { timeoutSec: 15 }).split(/\r?\n/);
  return names
    .map((name) => name.trim())
    .filter((name) => /^[\w.-]+$/.test(name) && !running.has(name))
    .map((name) => ({
      target: 'android',
      kind: 'emulator',
      id: `avd:${name}`,
      name,
      state: 'shutdown',
    }));
}

export type StartEmulator = (name: string) => Promise<{ exitCode: number | null; signalCode: string | null }>;

export const startEmulator: StartEmulator = async (name) => {
  const child = spawn(androidTool('emulator'), ['-avd', name], { detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();
  return child;
};

export async function prepareAndroid(
  selected: MobileDevice,
  run: typeof execTool,
  start: StartEmulator,
): Promise<MobileDevice> {
  const boot = selected.state === 'shutdown';
  const child = boot ? await start(selected.name) : undefined;
  let device = boot ? undefined : selected;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null))
      throw new Error(
        `Emulator ${selected.name} exited during startup (${child.signalCode ?? child.exitCode}). Run emulator -avd ${selected.name} to diagnose.`,
      );
    // Another emulator can register while ours is booting. Only accept the selected AVD.
    if (!device) {
      const matches = attachedAndroid(run).filter(
        (d) => d.kind === 'emulator' && d.name === selected.name && d.state === 'booted',
      );
      if (matches.length > 1) throw new Error(`Several emulators run ${selected.name}. Select one with --serial.`);
      device = matches[0];
    }
    if (device) {
      const serial = device.id;
      const getprop = (key: string) =>
        run(androidTool('adb'), ['-s', serial, 'shell', 'getprop', key], { timeoutSec: 10 }).trim();
      if (device.kind === 'device' || getprop('sys.boot_completed') === '1') {
        const abi = getprop('ro.product.cpu.abi');
        if (!ANDROID_ABI_NAMES.includes(abi))
          throw new Error(
            `Unsupported Android ABI "${abi}" on ${serial}. Choose a target with one of ${ANDROID_ABI_NAMES.join(', ')}.`,
          );
        return { ...device, abi };
      }
    }
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for Android emulator ${selected.name} to boot.`);
}
