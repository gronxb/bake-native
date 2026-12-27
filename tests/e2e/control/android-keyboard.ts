import { isApksimDevicePool } from '@bake-native/testing/providers';
import type { DeviceSession } from '@e2e-dev/mobile';
import { adbShell, attachedSessionSerial, csv } from '../support/device-motion.ts';
import { expectRealKeyboard } from '../support/test-keyboard.ts';
import type { Env } from './types.ts';

export type KeyboardWorker = Pick<DeviceSession, 'deviceId' | 'session' | 'selection'>;

// The engine can change the active IME between preflight and the first tap. Read the worker's
// own device here. A serial alone cannot identify a remote emulator on this computer's adb.
export function checkKeyboardAfterOpen(
  worker: KeyboardWorker,
  env: Env = process.env,
  shell = adbShell,
  leasedBy = attachedSessionSerial,
): void {
  if (env.E2E_CONTROL?.trim() === 'expo' || env.E2E_ANDROID_CLOUD === '1') return;
  const sessions = csv(env.E2E_ANDROID_CLOUD_SESSIONS);
  const server = env.E2E_ADB_SERVER_SOCKET || undefined;
  let serial = worker.selection.serial ?? worker.deviceId;
  let session: string | undefined;
  if (sessions.length) {
    if (!server) return; // Preflight reported NOT READ. Never query a local namesake.
    const slot = sessions.length === 1 ? 0 : Number(worker.session.split('-').at(-1));
    session = sessions[slot];
    const named = csv(env.E2E_ANDROID_SERIAL);
    const own = session && leasedBy(session);
    const single = sessions.length === 1 && named.length === 1 ? named[0] : undefined;
    const bound = own ?? single;
    if (!session || !bound || (single && bound !== single)) {
      throw new Error('SETUP: cannot identify the Android keyboard device for this lease');
    }
    serial = bound;
  } else {
    if (env.AGENT_DEVICE_DAEMON_BASE_URL) return;
    if (isApksimDevicePool(csv(env.E2E_ANDROID_DEVICE || env.E2E_ANDROID_SERIAL))) return;
  }
  try {
    expectRealKeyboard(shell(serial, server), serial, session);
  } catch (cause) {
    throw new Error(`SETUP: Android keyboard after launch: ${cause instanceof Error ? cause.message : cause}`, {
      cause,
    });
  }
}
