import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Runtime = { identifier: string; version: string; isAvailable: boolean };
type Device = { name: string; udid: string; state: string; deviceTypeIdentifier: string; isAvailable: boolean };

const pinned = 'com.apple.CoreSimulator.SimRuntime.iOS-27-2';
const models = ['iPhone 18 Pro', 'iPhone 17', 'iPhone 16 Pro'];

function rank(device: Device) {
  const index = models.indexOf(device.name);
  return index < 0 ? models.length : index;
}

export function selectSimulator(runtimes: Runtime[], devices: Record<string, Device[]>) {
  const ios = runtimes
    .filter((r) => r.isAvailable && r.identifier.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-'))
    .sort(
      (a, b) =>
        Number(b.identifier === pinned) - Number(a.identifier === pinned) ||
        b.version.localeCompare(a.version, 'en', { numeric: true }) ||
        a.identifier.localeCompare(b.identifier, 'en'),
    );
  for (const { identifier } of ios) {
    const [device] = (devices[identifier] ?? [])
      .filter((d) => d.isAvailable && d.deviceTypeIdentifier.includes('.iPhone-') && d.udid)
      .sort(
        (a, b) =>
          Number(b.state === 'Booted') - Number(a.state === 'Booted') ||
          rank(a) - rank(b) ||
          a.name.localeCompare(b.name, 'en') ||
          a.udid.localeCompare(b.udid, 'en'),
      );
    if (device) return { runtime: identifier, device };
  }
  throw new Error('No available iPhone simulator. ' + JSON.stringify({ runtimes, devices }));
}

type Execute = (command: string, args: string[], timeout: number) => string;
const listRuntimes = ['simctl', 'list', 'runtimes', 'available', '-j'];
const listDevices = ['simctl', 'list', 'devices', 'available', '-j'];

function diagnostics(run: Execute, temp: string, udid: string | undefined, runtimes: string, devices: string) {
  const dir = join(temp, 'apple-host-diagnostics');
  mkdirSync(dir, { recursive: true });
  // If CoreSimulator stopped responding, keep the last successful inventory.
  function capture(command: string, args: string[], fallback = '') {
    try {
      return run(command, args, 30_000);
    } catch (error) {
      console.warn(`Failed to capture ${command} ${args.join(' ')}: ${error.message}`);
      return fallback;
    }
  }
  const processes = capture('ps', ['-axco', 'pid=,comm='])
    .split('\n')
    .filter((line) => /CoreSimulator|launchd_sim|simctl/.test(line));
  writeFileSync(join(dir, 'boot-processes.txt'), processes.join('\n'));
  writeFileSync(join(dir, 'boot-devices.json'), capture('xcrun', listDevices, devices));
  writeFileSync(join(dir, 'boot-runtimes.json'), capture('xcrun', listRuntimes, runtimes));
  if (udid) {
    const log = capture('xcrun', ['simctl', 'spawn', udid, 'log', 'show', '--last', '5m', '--style', 'compact']);
    writeFileSync(join(dir, 'boot-sim.log'), log);
  }
}

export function bootSimulator(run: Execute, temp: string, output: string, now = () => performance.now()) {
  const deadline = now() + 5 * 60_000;
  function execute(args: string[]) {
    const remaining = Math.ceil(deadline - now());
    if (remaining <= 0) throw Object.assign(new Error('Simulator boot deadline exceeded'), { code: 'ETIMEDOUT' });
    return run('xcrun', args, remaining);
  }

  let runtimes = '';
  let devices = '';
  let udid: string | undefined;
  try {
    runtimes = execute(listRuntimes);
    devices = execute(listDevices);
    const { runtime, device } = selectSimulator(JSON.parse(runtimes).runtimes, JSON.parse(devices).devices);
    udid = device.udid;
    console.log(`Selected ${runtime}: ${device.name} (${udid}, ${device.state})`);
    const start = now();
    try {
      if (device.state !== 'Booted') execute(['simctl', 'boot', udid]);
      execute(['simctl', 'bootstatus', udid, '-b']);
    } finally {
      console.log(`Simulator boot duration: ${((now() - start) / 1000).toFixed(3)} seconds`);
    }
    appendFileSync(output, `udid=${udid}\n`);
    return 0;
  } catch (error) {
    console.error(`::error::${error.message}`);
    diagnostics(run, temp, udid, runtimes, devices);
    return error.code === 'ETIMEDOUT' ? 124 : 1;
  }
}

if (import.meta.main) {
  const run: Execute = (command, args, timeout) =>
    execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024 * 1024,
    });
  process.exitCode = bootSimulator(run, process.env.RUNNER_TEMP, process.env.GITHUB_OUTPUT);
}
