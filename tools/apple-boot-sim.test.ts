import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { bootSimulator, selectSimulator } from './apple-boot-sim.ts';

function runtime(version: string) {
  return {
    identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-' + version.replaceAll('.', '-'),
    version,
    isAvailable: true,
  };
}

function phone(name: string, udid: string, state = 'Shutdown') {
  return {
    name,
    udid,
    state,
    isAvailable: true,
    deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.' + name.replaceAll(' ', '-'),
  };
}

const pinned = runtime('27.2');
const other = runtime('27.10');
const preferred = phone('iPhone 18 Pro', 'B');
const ready = phone('iPhone 16 Pro', 'C', 'Booted');

test('prefers the pinned runtime over a newer booted phone, then readiness over model', () => {
  const devices = { [other.identifier]: [ready], [pinned.identifier]: [preferred] };
  expect(selectSimulator([other, pinned], devices)).toEqual({ runtime: pinned.identifier, device: preferred });
  devices[pinned.identifier].push(ready);
  expect(selectSimulator([pinned, other], devices).device).toEqual(ready);
});

test('fallback uses numeric versions, then model preference, name and UDID regardless of list order', () => {
  const older = runtime('27.9');
  const first = phone('iPhone 18 Pro', 'A');
  const phones = [phone('iPhone 17', 'D'), preferred, first];
  for (const order of [phones, [...phones].reverse()]) {
    const devices = { [older.identifier]: [ready], [other.identifier]: order };
    expect(selectSimulator([older, other], devices)).toEqual({ runtime: other.identifier, device: first });
  }
  const fallback = phone('iPhone 13', 'F');
  expect(selectSimulator([other], { [other.identifier]: [phone('iPhone 14', 'E'), fallback] }).device).toEqual(
    fallback,
  );
});

test('rejects unavailable runtimes, non-iOS devices, iPads and unavailable phones with both inventories', () => {
  const tv = { ...other, identifier: 'com.apple.CoreSimulator.SimRuntime.tvOS-27-10' };
  const runtimes = [tv, pinned, { ...other, isAvailable: false }];
  const devices = {
    [tv.identifier]: [ready],
    [other.identifier]: [preferred],
    [pinned.identifier]: [phone('iPad Pro', 'D'), { ...preferred, isAvailable: false }],
  };
  expect(() => selectSimulator(runtimes, devices)).toThrow(/No available iPhone/);
  expect(() => selectSimulator(runtimes, devices)).toThrow(JSON.stringify({ runtimes, devices }));
});

function runner(device = preferred) {
  const dir = mkdtempSync(join(tmpdir(), 'apple-boot-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output');
  const runtimes = JSON.stringify({ runtimes: [pinned] });
  const devices = JSON.stringify({ devices: { [pinned.identifier]: [device] } });
  const run = vi.fn((command: string, args: string[], timeout: number) => {
    if (timeout <= 0) throw new Error('unbounded command');
    if (command === 'ps') return '1 launchd\n2 CoreSimulatorService\n3 launchd_sim\n4 simctl';
    if (args[1] === 'list') return args[2] === 'runtimes' ? runtimes : devices;
    if (args[1] === 'spawn') return 'simulator log';
    return '';
  });
  return {
    run,
    dir,
    output,
    runtimes,
    devices,
    read: (file: string) => readFileSync(join(dir, 'apple-host-diagnostics', file), 'utf8'),
  };
}

test.each([preferred, ready])('waits for readiness before publishing a $state device', (device) => {
  const { run, dir, output } = runner(device);
  expect(bootSimulator(run, dir, output)).toBe(0);
  expect(run.mock.calls.map(([cmd, args]) => [cmd, ...args].join(' '))).toEqual([
    'xcrun simctl list runtimes available -j',
    'xcrun simctl list devices available -j',
    ...(device.state === 'Booted' ? [] : ['xcrun simctl boot B']),
    'xcrun simctl bootstatus ' + device.udid + ' -b',
  ]);
  expect(readFileSync(output, 'utf8')).toBe('udid=' + device.udid + '\n');
});

test('a stalled bootstatus uses the remaining deadline and saves bounded diagnostics without publishing a UDID', () => {
  const { run, dir, output, read, runtimes, devices } = runner();
  let now = 0;
  const execute = (cmd: string, args: string[], timeout: number) => {
    if (args[1] === 'list' && now > 0) throw new Error('CoreSimulator unresponsive');
    if (args[1] === 'boot') now += 20_000;
    if (args[1] === 'bootstatus') {
      expect(timeout).toBe(280_000);
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    }
    return run(cmd, args, timeout);
  };
  expect(bootSimulator(execute, dir, output, () => now)).toBe(124);
  expect(() => readFileSync(output)).toThrow(/ENOENT/);
  expect(read('boot-runtimes.json')).toBe(runtimes);
  expect(read('boot-devices.json')).toBe(devices);
  expect(read('boot-processes.txt')).toBe('2 CoreSimulatorService\n3 launchd_sim\n4 simctl');
  expect(read('boot-sim.log')).toBe('simulator log');
  expect(run).toHaveBeenCalledWith(
    'xcrun',
    ['simctl', 'spawn', 'B', 'log', 'show', '--last', '5m', '--style', 'compact'],
    30_000,
  );
});

test('boot failure stops before readiness and still collects diagnostics if simulator logging fails', () => {
  const { run, dir, output, read, devices } = runner();
  const execute = (cmd: string, args: string[], timeout: number) => {
    if (args[1] === 'boot' || args[1] === 'spawn') throw new Error('device unavailable');
    return run(cmd, args, timeout);
  };
  expect(bootSimulator(execute, dir, output)).toBe(1);
  expect(run.mock.calls.some(([, args]) => args[1] === 'bootstatus')).toBe(false);
  expect(read('boot-devices.json')).toBe(devices);
  expect(() => readFileSync(output)).toThrow(/ENOENT/);
});
