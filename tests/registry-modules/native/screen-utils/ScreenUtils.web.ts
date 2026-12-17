// ScreenUtils on the web: Screen Wake Lock API (navigator.wakeLock) and Screen Orientation API
// (screen.orientation). Brightness and screen-capture prevention reject with E_UNAVAILABLE.
// Spec: ScreenUtils.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { OrientationLock, ScreenOrientation, ScreenUtils } from './ScreenUtils.native';

function failure(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
}

interface ScreenOrientationLike {
  type?: string;
  lock?: (orientation: string) => Promise<void>;
  unlock?: () => void;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

let sentinel: WakeLockSentinelLike | null = null;

function screenOrientation(): ScreenOrientationLike | undefined {
  return (globalThis.screen as (Screen & { orientation?: ScreenOrientationLike }) | undefined)?.orientation;
}

function readOrientation(): ScreenOrientation {
  const type = screenOrientation()?.type;
  if (type === 'portrait-primary') return 'portrait';
  if (type === 'portrait-secondary') return 'portraitUpsideDown';
  if (type === 'landscape-primary') return 'landscapeLeft';
  if (type === 'landscape-secondary') return 'landscapeRight';
  if (typeof globalThis.innerWidth === 'number' && typeof globalThis.innerHeight === 'number') {
    return globalThis.innerWidth >= globalThis.innerHeight ? 'landscapeLeft' : 'portrait';
  }
  return 'unknown';
}

function toWebLock(lock: OrientationLock): string {
  switch (lock) {
    case 'default':
    case 'all':
      return 'any';
    case 'portrait':
      return 'portrait';
    case 'landscape':
      return 'landscape';
    case 'landscapeLeft':
      return 'landscape-primary';
    case 'landscapeRight':
      return 'landscape-secondary';
    default:
      throw failure('E_ARGUMENT', `ScreenUtils.lockOrientation: unsupported lock "${String(lock)}"`);
  }
}

function mapWebError(method: string, err: unknown): Error {
  const name = (err as { name?: string } | null)?.name;
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'NotSupportedError') {
    return failure('E_UNAVAILABLE', `ScreenUtils.${method}: ${msg}`);
  }
  return failure('E_FAILED', `ScreenUtils.${method} failed: ${msg}`);
}

const web: ScreenUtils = {
  async setKeepAwake(enabled) {
    const wl = (globalThis.navigator as (Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockSentinelLike> } }) | undefined)?.wakeLock;
    if (enabled) {
      if (!wl) throw failure('E_UNAVAILABLE', 'ScreenUtils.setKeepAwake: Screen Wake Lock API is unavailable');
      if (!sentinel || sentinel.released) {
        try {
          sentinel = await wl.request('screen');
        } catch (err) {
          throw mapWebError('setKeepAwake', err);
        }
      }
    } else if (sentinel) {
      try {
        await sentinel.release();
      } catch (err) {
        throw mapWebError('setKeepAwake', err);
      } finally {
        sentinel = null;
      }
    }
  },
  async getBrightness() {
    throw failure('E_UNAVAILABLE', 'ScreenUtils.getBrightness is not available in web browsers');
  },
  async setBrightness(value) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw failure('E_ARGUMENT', 'ScreenUtils.setBrightness: value must be finite and in [0, 1]');
    }
    throw failure('E_UNAVAILABLE', 'ScreenUtils.setBrightness is not available in web browsers');
  },
  async getOrientation() {
    return readOrientation();
  },
  async lockOrientation(lock) {
    const ori = screenOrientation();
    if (typeof ori?.lock !== 'function') {
      throw failure('E_UNAVAILABLE', 'ScreenUtils.lockOrientation: Screen Orientation lock API is unavailable');
    }
    try {
      await ori.lock(toWebLock(lock));
    } catch (err) {
      throw mapWebError('lockOrientation', err);
    }
  },
  async unlockOrientation() {
    try {
      screenOrientation()?.unlock?.();
    } catch (err) {
      throw mapWebError('unlockOrientation', err);
    }
  },
  async preventScreenCapture() {
    throw failure('E_UNAVAILABLE', 'ScreenUtils.preventScreenCapture is not available in web browsers');
  },
  onOrientationChange(emit) {
    const notify = () => emit(readOrientation());
    const ori = screenOrientation();
    if (ori?.addEventListener) {
      ori.addEventListener('change', notify);
      return () => ori.removeEventListener?.('change', notify);
    }
    globalThis.addEventListener?.('resize', notify);
    return () => globalThis.removeEventListener?.('resize', notify);
  },
};

registerWebModule('ScreenUtils', web);
