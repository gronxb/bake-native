import { select } from '@clack/prompts';
import { answer, interactiveTerminal } from './terminal.ts';
import {
  androidLauncher,
  androidTool,
  attachedAndroid,
  prepareAndroid,
  type StartEmulator,
  startEmulator,
  stoppedEmulators,
  verifyEmulator,
} from './mobile-android.ts';
import { bootSimulator, iosDevices, simulators } from './mobile-ios.ts';
import {
  candidates,
  selector,
  type MobileDevice,
  type MobileSelection,
  type MobileTarget,
} from './mobile-selection.ts';
import { execTool } from './tool-run.ts';

export { androidTool };
export type { MobileDevice, MobileSelection, MobileTarget };

async function choose(matches: MobileDevice[], json = false) {
  if (matches.length === 1) return matches[0];
  const choices = matches.map((d, i) => `  ${i + 1}. ${d.name} ${d.os ?? ''} (${d.id})`).join('\n');
  if (json || !process.stdin.isTTY || !interactiveTerminal(process.stderr)) {
    const flag = matches[0].target === 'ios' ? '--udid' : matches[0].state === 'shutdown' ? '--emulator' : '--serial';
    throw new Error(`Several devices match. Choose one with ${flag}:\n${choices}`);
  }
  return answer(
    await select<MobileDevice>({
      message: 'Choose a device',
      output: process.stderr,
      options: matches.map((device) => ({
        value: device,
        label: [device.name, device.os].filter(Boolean).join(' '),
        hint: `${device.state} · ${device.id}`,
      })),
    }),
  );
}

export function mobileDevices(run: typeof execTool, start: StartEmulator) {
  async function listMobileDevices(target?: MobileTarget): Promise<MobileDevice[]> {
    const devices: MobileDevice[] = [];
    const errors: string[] = [];
    // A developer may only have one SDK, or use adb without installing the emulator.
    function collect(list: () => MobileDevice[]) {
      try {
        devices.push(...list());
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (target === 'ios' || (!target && process.platform === 'darwin')) {
      collect(() => simulators(run));
      collect(() => iosDevices(run));
    }
    if (target !== 'ios') {
      collect(() => attachedAndroid(run));
      collect(() => stoppedEmulators(run, devices));
    }
    if (errors.length && !devices.length) throw new Error(errors.join('\n'));
    for (const error of errors) console.error(`Device discovery: ${error}`);
    return devices;
  }

  async function selectMobileDevice(target: MobileTarget, options: MobileSelection = {}): Promise<MobileDevice> {
    const wanted = selector(target, options, process.env.ANDROID_SERIAL);
    if (target === 'ios') {
      const all = wanted.kind === 'device' ? [] : simulators(run);
      if (wanted.kind === 'device' || (wanted.id && !all.some((d) => d.id === wanted.id))) all.push(...iosDevices(run));
      const device = await choose(candidates(all, wanted), options.json);
      return device.kind === 'device' ? device : bootSimulator(device, run);
    }
    const all = attachedAndroid(run);
    const running = all.some(
      (d) => d.kind === 'emulator' && d.state === 'booted' && (!wanted.name || d.name === wanted.name),
    );
    if ((wanted.kind === 'emulator' && !running) || (!wanted.kind && wanted.id?.startsWith('avd:')))
      all.push(...stoppedEmulators(run, all));
    return prepareAndroid(await choose(candidates(all, wanted), options.json), run, start);
  }

  async function installMobileApp(device: MobileDevice, path: string): Promise<void> {
    const { id } = device;
    if (device.target === 'android') {
      verifyEmulator(device, run);
      const result = run(androidTool('adb'), ['-s', id, 'install', '-r', '-t', path]);
      if (!/^Success\s*$/m.test(result)) throw new Error(`Android install failed on ${id}: ${result.trim()}`);
    } else if (device.kind === 'simulator') run('xcrun', ['simctl', 'install', id, path]);
    else run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', id, path]);
  }

  async function launchMobileApp(device: MobileDevice, appId: string): Promise<void> {
    const { id } = device;
    if (device.target === 'android') {
      // adb shell sends one command to the remote shell. Only accept a validated package name.
      if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(appId))
        throw new Error(`Invalid Android application ID: ${appId}`);
      const adb = (...args: string[]) => run(androidTool('adb'), ['-s', id, ...args]);
      const component = await androidLauncher(appId, adb);
      if (!component) throw new Error(`No launcher Activity for ${appId} on ${id}.`);
      const output = adb('shell', 'am', 'start', '-W', '-S', '-n', component);
      if (!/^Status:\s*ok\s*$/m.test(output)) throw new Error(`Android launch failed on ${id}: ${output.trim()}`);
    } else if (device.kind === 'simulator')
      run('xcrun', ['simctl', 'launch', '--terminate-running-process', id, appId]);
    else run('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', id, '--terminate-existing', appId]);
  }

  return { listMobileDevices, selectMobileDevice, installMobileApp, launchMobileApp };
}

export const { listMobileDevices, selectMobileDevice, installMobileApp, launchMobileApp } = mobileDevices(
  execTool,
  startEmulator,
);
