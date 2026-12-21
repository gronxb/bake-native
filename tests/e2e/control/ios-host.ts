import { closeSync, constants, fstatSync, ftruncateSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { targetSelected } from '../mobile-run.ts';
import { simulatorRun, startSimulatorRun, waitForHost } from './ios-policy.ts';
import type { Env } from './types.ts';

// Darwin <sys/fcntl.h>. Node does not export O_EXLOCK. The kernel drops the flock on
// close, including signal death and SIGKILL. Never unlink the inode or trust a stale PID.
const O_EXLOCK = 0x20;
const hostFile = '/Users/Shared/.bake-native-ios.lock';

export function tryIosHost(file: string, owner: string): (() => void) | undefined {
  if (process.platform !== 'darwin') throw new Error('iOS simulator locks require macOS');
  let fd: number;
  try {
    fd = openSync(
      file,
      constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK | O_EXLOCK,
      0o600,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EAGAIN') return;
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error(`Invalid iOS simulator lock at ${file}`);
    ftruncateSync(fd, 0);
    writeFileSync(fd, owner);
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return () => closeSync(fd);
}

export async function acquireIosHost(file = hostFile): Promise<() => void> {
  if (process.platform !== 'darwin') return () => {};
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    return await waitForHost(
      () => tryIosHost(file, JSON.stringify({ pid: process.pid, cwd: process.cwd(), since: new Date().toISOString() })),
      () => delay(500, undefined, { signal: controller.signal }),
      () => console.error(`Waiting for the iOS simulator host held by ${readFileSync(file, 'utf8')}`),
    );
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

export async function prepareIosHost(env: Env, argv: readonly string[], setup: () => void): Promise<void> {
  if (!simulatorRun(env, argv, typeof process.send !== 'function', targetSelected('ios', argv))) return setup();
  await startSimulatorRun(acquireIosHost, setup, (release) => process.once('exit', release));
}
