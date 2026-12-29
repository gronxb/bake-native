import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { parseModuleSpec, webSpec as generateWebSpec } from '../../../packages/codegen/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const specPath = resolve(repo, 'registry/modules/app-info/AppInfo.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'AppInfo.native.ts');
const specGlueBody = generateWebSpec(spec).replace(/^import .*$/m, '');

const saved = new Map<string, PropertyDescriptor | undefined>();

function setGlobal(key: string, value: unknown): void {
  if (!saved.has(key)) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  if (value === undefined) {
    Object.defineProperty(globalThis, key, { value: undefined, configurable: true, writable: true });
  } else {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
}

function restoreGlobals(): void {
  for (const [key, desc] of saved.entries()) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  saved.clear();
}

async function loadAppInfo() {
  vi.resetModules();
  const core = await import('@bake-native/core');
  new Function('webSpec', specGlueBody)(core.webSpec);
  await import('../../../registry/modules/app-info/AppInfo.web.ts');
  const mod = await import('../../../registry/modules/app-info/AppInfo.native.ts');
  return { AppInfo: mod.AppInfo, core };
}

describe('AppInfo module', () => {
  beforeEach(() => {
    restoreGlobals();
  });

  afterEach(() => {
    restoreGlobals();
  });

  test('uses the host SDK level even when Android releases match, and tolerates older hosts', async () => {
    for (const sdk of [31, 32, undefined]) {
      vi.resetModules();
      const host = { osName: 'Android', osVersion: '12', ...(sdk === undefined ? {} : { androidApiLevel: sdk }) };
      setGlobal('__bnModules', { AppInfo: Object.freeze(host) });
      const { AppInfo } = await import('../../../registry/modules/app-info/AppInfo.native.ts');
      expect(AppInfo.osVersion).toBe('12');
      expect(AppInfo.androidApiLevel).toBe(sdk ?? null);
      const core = await import('@bake-native/core');
      expect(core.hasNative('AppInfo.androidApiLevel')).toBe(sdk !== undefined);
      if (sdk === undefined) {
        const strict = core.NativeModuleRegistry.getEnforcing<typeof AppInfo>('AppInfo');
        expect(() => strict.androidApiLevel).toThrowError(expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }));
      }
      expect(() => AppInfo.appVersion).toThrowError(expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }));
    }
  });

  test.each([true, false])('older signal hosts return null with member lists present = %s', async (listed) => {
    vi.resetModules();
    const invokeModule = vi.fn();
    setGlobal('__bn', { invokeModule });
    setGlobal('__bnAllowedMethods', listed ? { AppInfo: ['osName', 'osVersion'] } : undefined);
    setGlobal('__bnModuleConstants', { AppInfo: { osName: 'Android', osVersion: '12' } });
    const { AppInfo } = await import('../../../registry/modules/app-info/AppInfo.native.ts');
    const { NativeModuleRegistry } = await import('@bake-native/core');
    const strict = NativeModuleRegistry.getEnforcing<typeof AppInfo>('AppInfo');
    if (listed)
      expect(() => strict.androidApiLevel).toThrowError(expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }));
    else expect(typeof strict.androidApiLevel).toBe('function');
    expect(AppInfo.osVersion).toBe('12');
    expect(AppInfo.androidApiLevel).toBeNull();
    expect(invokeModule).not.toHaveBeenCalled();
  });

  test('parses every supported user-agent platform and origin', async () => {
    const cases: Array<{
      ua: string;
      platform?: string;
      origin?: string;
      osName: string;
      osVersion: string;
      bundleId: string | null;
    }> = [
      {
        ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2_1 like Mac OS X) AppleWebKit/605.1.15',
        origin: 'https://app.example.com',
        osName: 'iOS',
        osVersion: '18.2.1',
        bundleId: 'https://app.example.com',
      },
      {
        ua: 'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15',
        origin: 'https://ipad.example.com',
        osName: 'iPadOS',
        osVersion: '17.6',
        bundleId: 'https://ipad.example.com',
      },
      {
        ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36',
        origin: 'https://android.example.com',
        osName: 'Android',
        osVersion: '15',
        bundleId: 'https://android.example.com',
      },
      {
        ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        origin: 'http://localhost:3000',
        osName: 'Windows',
        osVersion: '10.0',
        bundleId: 'http://localhost:3000',
      },
      {
        ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1_1) AppleWebKit/605.1.15',
        origin: 'https://mac.example.com',
        osName: 'macOS',
        osVersion: '15.1.1',
        bundleId: 'https://mac.example.com',
      },
      {
        ua: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36',
        origin: 'null',
        osName: 'ChromeOS',
        osVersion: '',
        bundleId: null,
      },
      {
        ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
        origin: '',
        osName: 'Linux',
        osVersion: '',
        bundleId: null,
      },
      {
        ua: 'CustomBrowser/1.0',
        platform: 'FreeBSD',
        osName: 'FreeBSD',
        osVersion: '',
        bundleId: null,
      },
    ];

    for (const c of cases) {
      setGlobal('navigator', {
        userAgent: c.ua,
        ...(c.platform ? { userAgentData: { platform: c.platform } } : {}),
      });
      setGlobal('location', c.origin !== undefined ? { origin: c.origin } : undefined);
      const { AppInfo } = await loadAppInfo();
      expect(AppInfo.appVersion).toBeNull();
      expect(AppInfo.buildNumber).toBeNull();
      expect(AppInfo.deviceModel).toBeNull();
      expect(AppInfo.deviceName).toBeNull();
      expect(AppInfo.bundleId).toBe(c.bundleId);
      expect(AppInfo.osName).toBe(c.osName);
      expect(AppInfo.osVersion).toBe(c.osVersion);
      expect(AppInfo.androidApiLevel).toBeNull();
    }
  });

  test('missing navigator and location fall back safely without throwing', async () => {
    setGlobal('navigator', undefined);
    setGlobal('location', undefined);
    const { AppInfo } = await loadAppInfo();
    expect(AppInfo.appVersion).toBeNull();
    expect(AppInfo.buildNumber).toBeNull();
    expect(AppInfo.bundleId).toBeNull();
    expect(AppInfo.deviceModel).toBeNull();
    expect(AppInfo.deviceName).toBeNull();
    expect(AppInfo.osName).toBe('web');
    expect(AppInfo.osVersion).toBe('');
  });

  test('hasNative and proxy fail closed for unknown and Object.prototype members', async () => {
    setGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)' });
    setGlobal('location', { origin: 'https://bake-native.com' });
    const { AppInfo, core } = await loadAppInfo();

    expect(core.hasNative('AppInfo')).toBe(true);
    for (const member of spec.members) {
      expect(core.hasNative(`AppInfo.${member.name}`)).toBe(true);
    }
    for (const bad of ['noSuchMember', 'toString', 'valueOf', 'constructor', 'hasOwnProperty']) {
      expect(core.hasNative(`AppInfo.${bad}`)).toBe(false);
    }
    expect(core.hasNative('UnknownModule')).toBe(false);

    expect(() => (AppInfo as unknown as Record<string, unknown>).noSuchMember).toThrowError(
      expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }),
    );
    expect(() => (AppInfo as unknown as Record<string, unknown>).toString).toThrowError(
      expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }),
    );
  });
});
