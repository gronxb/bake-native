import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SimulatorDevice } from './devices.ts';
import type { MobileDevice } from './mobile-selection.ts';
import type { execTool } from './tool-run.ts';

export function simulators(run: typeof execTool): MobileDevice[] {
  const { devices } = JSON.parse(run('xcrun', ['simctl', 'list', 'devices', 'available', '-j'])) as {
    devices: Record<string, SimulatorDevice[]>;
  };
  const result: MobileDevice[] = [];
  for (const [runtime, sims] of Object.entries(devices)) {
    const version = runtime.match(/(?:^|\.)iOS-([\d-]+)$/)?.[1];
    if (!version) continue;
    for (const sim of sims) {
      if (!sim.udid || sim.isAvailable === false) continue;
      result.push({
        target: 'ios',
        kind: 'simulator',
        id: sim.udid,
        name: sim.name,
        os: `iOS ${version.replaceAll('-', '.')}`,
        state: sim.state.toLowerCase(),
      });
    }
  }
  return result;
}

export function iosDevices(run: typeof execTool): MobileDevice[] {
  const dir = mkdtempSync(join(tmpdir(), 'bake-devices-'));
  const path = join(dir, 'devices.json');
  try {
    run('xcrun', ['devicectl', 'list', 'devices', '--json-output', path], { timeoutSec: 20 });
    const result: MobileDevice[] = [];
    for (const item of JSON.parse(readFileSync(path, 'utf8')).result.devices) {
      const hw = item.hardwareProperties;
      const dev = item.deviceProperties;
      const connection = item.connectionProperties;
      if (hw?.platform !== 'iOS' || !hw.udid || connection?.transportType === 'sameMachine') continue;
      const online = connection?.tunnelState
        ? ['connected', 'available'].includes(connection.tunnelState)
        : connection?.transportType === 'wired';
      result.push({
        target: 'ios',
        kind: 'device',
        id: hw.udid,
        name: dev?.name || hw.marketingName || hw.udid,
        os: dev?.osVersionNumber ? `iOS ${dev.osVersionNumber}` : undefined,
        state: !online ? 'disconnected' : connection.pairingState === 'unpaired' ? 'unpaired' : 'connected',
      });
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function bootSimulator(device: MobileDevice, run: typeof execTool): MobileDevice {
  run('xcrun', ['simctl', 'bootstatus', device.id, '-b']);
  const developer = run('xcode-select', ['-p']).trim();
  const hub = developer ? join(developer, '../Applications/DeviceHub.app') : '';
  if (hub && existsSync(hub)) run('open', ['-a', hub, `devices://device/open?id=${encodeURIComponent(device.id)}`]);
  else run('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', device.id]);
  return { ...device, state: 'booted' };
}
