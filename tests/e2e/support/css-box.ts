import { createAdb } from '@bake-native/testing/adb';
import type { Device } from '@e2e-dev/mobile';

type Box = { x: number; y: number; width: number; height: number };

/** Screen-space units per CSS pixel. A dp snapshot reports the active Android display
 * density without changing the session's native coordinates for taps and screenshots. */
export async function cssScale(
  platform: string,
  device?: Device,
  {
    env = process.env,
    adb = createAdb,
  }: {
    env?: Record<string, string | undefined>;
    adb?: (options: { serial: string; server: string }) => { shell(command: string): Promise<string> };
  } = {},
): Promise<number> {
  if (platform !== 'android') return 1;
  if (!device) throw new Error('Measuring Android layout requires a device');
  // The attached-session proxy validates the serial against its lease, but its
  // CLI bridge does not forward the SDK's coordinateUnit request metadata.
  const serial = env.E2E_ANDROID_SERIAL;
  const server = env.E2E_ADB_SERVER_SOCKET;
  if (server && serial && !serial.includes(',')) {
    return androidScale(await adb({ serial, server }).shell('wm density'));
  }
  const { coordinates } = await device.unstable_raw.client.capture.snapshot({ coordinateUnit: 'dp' });
  if (coordinates?.unit !== 'dp') throw new Error('Android did not report a display density');
  return validScale(coordinates.pixelDensity);
}

/** Standalone Android pipelines have an adb fixture instead of a device session. */
export function androidScale(report: string): number {
  const dpi = report.match(/Override density:\s*(\d+)/) ?? report.match(/Physical density:\s*(\d+)/);
  return validScale(Number(dpi?.[1]) / 160);
}

function validScale(scale: number) {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Expected a positive display density');
  return scale;
}

/** Convert a layout measurement only. Keep the original box for device input and image crops. */
export function cssBox(box: Box, scale: number): Box {
  validScale(scale);
  return { x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale };
}
