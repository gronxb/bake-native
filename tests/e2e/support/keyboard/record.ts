import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdb } from '@bake-native/testing/adb';
import { resolveCloudBinary } from '@bake-native/testing/providers';
import type { Device } from '@e2e-dev/mobile';

/** `scale`: how much slower Android's animations ran in the recording. */
export async function recordKeyboard<T>(device: Device, action: () => Promise<T>) {
  const { client, platform } = device.unstable_raw;
  const dir = process.env.AGENT_TMP ?? tmpdir();
  const name = join(dir, `keyboard-${randomUUID()}`);
  const capture = async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return action();
  };

  // Emulator screenrecord can deliver only a few frames over a normal IME animation.
  // The control layer checks that this adb device is the attached session's own.
  const { E2E_ANDROID_SERIAL: serial, E2E_ADB_SERVER_SOCKET: server } = process.env;
  if (platform === 'android' && serial && server && !serial.includes(',')) {
    const adb = createAdb({ serial, server });
    const prior = await adb.shell('settings get global animator_duration_scale');
    try {
      await adb.shell('settings put global animator_duration_scale 4');
      const [video, result] = await Promise.all([
        adb.execOut('screenrecord --output-format=h264 --time-limit 8 -'),
        capture(),
      ]);
      const path = name + '.h264';
      writeFileSync(path, video);
      return { path, result, scale: 4 };
    } finally {
      await adb.shell(
        !prior || prior === 'null'
          ? 'settings delete global animator_duration_scale'
          : `settings put global animator_duration_scale ${prior}`,
      );
    }
  }

  // The attached-session proxy does not serve the SDK's artifact download endpoint.
  // Run record stop in the output directory so the remote export lands beside its telemetry.
  const path = name + '.mp4';
  const sessions = process.env[`E2E_${platform.toUpperCase()}_CLOUD_SESSIONS`]?.split(',');
  const slot = Number(device.unstable_raw.session.split('-').at(-1));
  const session = sessions?.length === 1 ? sessions[0] : sessions?.[slot];
  const record = async (action: 'start' | 'stop') => {
    if (!session)
      return client.recording.record({ action, path: action === 'start' ? path : undefined, hideTouches: true });
    execFileSync(
      resolveCloudBinary(undefined, process.env),
      ['record', action, ...(action === 'start' ? [path] : []), '--hide-touches', '--session', session],
      { cwd: dir, timeout: 60000 },
    );
  };
  await record('start');
  try {
    return { path, result: await capture(), scale: 1 };
  } finally {
    await record('stop');
  }
}
