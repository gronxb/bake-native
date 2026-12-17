// Web, webSpec glue, and hasNative() fail-closed tests for registry/modules/permissions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = join(repo, 'registry/modules/permissions');
const specFile = 'Permissions.native.ts';

const raw: Record<string, any> = vi.hoisted(() => ({}));
vi.mock('@bake-native/core', async (original) => {
  const core: any = await original();
  return {
    ...core,
    registerWebModule(name: string, impl: unknown) {
      raw[name] = impl;
      core.registerWebModule(name, impl);
    },
  };
});

let perms: any;
const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origNotificationDesc = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
const origPublicKeyDesc = Object.getOwnPropertyDescriptor(globalThis, 'PublicKeyCredential');

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function restoreGlobals() {
  for (const [name, desc] of [
    ['navigator', origNavigatorDesc],
    ['Notification', origNotificationDesc],
    ['PublicKeyCredential', origPublicKeyDesc],
  ] as const) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete (globalThis as any)[name];
  }
}

async function rejected(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await fn();
  } catch (e: any) {
    return { code: e?.code, message: e?.message };
  }
  assert.fail('expected rejection');
}

beforeAll(async () => {
  assert.equal(hasNative('Permissions'), false);
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/permissions/Permissions.web.ts');
  perms = NativeModuleRegistry.getEnforcing('Permissions');
});

afterEach(() => {
  restoreGlobals();
});

describe('Permissions on web', () => {
  test('hasNative reports module and members after registration', () => {
    assert.equal(hasNative('Permissions'), true);
    assert.equal(hasNative('Permissions.status'), true);
    assert.equal(hasNative('Permissions.request'), true);
    assert.equal(hasNative('Permissions.canAskAgain'), true);
    assert.equal(hasNative('Permissions.nonExistent'), false);
  });

  test('fails closed when browser APIs are absent', async () => {
    setGlobal('navigator', {});
    setGlobal('Notification', undefined);
    setGlobal('PublicKeyCredential', undefined);

    for (const name of ['camera', 'microphone', 'location', 'locationAlways', 'notifications', 'biometrics', 'contacts', 'calendars', 'bluetooth']) {
      assert.equal(await perms.status(name), 'restricted', `status(${name})`);
      assert.equal(await perms.request(name), 'restricted', `request(${name})`);
      assert.equal(await perms.canAskAgain(name), false, `canAskAgain(${name})`);
    }
    // Photos uses browser file-picker gestures without a persistent permission prompt.
    assert.equal(await perms.status('photos'), 'granted');
    assert.equal(await perms.canAskAgain('photos'), false);
  });

  test('queries navigator.permissions and Notification.permission accurately', async () => {
    const queryMap: Record<string, string> = {
      camera: 'prompt',
      microphone: 'denied',
      geolocation: 'granted',
    };
    setGlobal('navigator', {
      permissions: {
        async query({ name }: { name: string }) {
          if (!(name in queryMap)) throw new TypeError('unsupported');
          return { state: queryMap[name] };
        },
      },
      mediaDevices: {
        async getUserMedia() {
          return { getTracks: () => [{ stop() {} }] };
        },
      },
      geolocation: {
        getCurrentPosition(ok: any) {
          ok({});
        },
      },
    });
    setGlobal('Notification', {
      permission: 'default',
      async requestPermission() {
        return 'granted';
      },
    });
    setGlobal('PublicKeyCredential', function PublicKeyCredential() {});

    assert.equal(await perms.status('camera'), 'undetermined');
    assert.equal(await perms.canAskAgain('camera'), true);
    assert.equal(await perms.status('microphone'), 'denied');
    assert.equal(await perms.canAskAgain('microphone'), false);
    assert.equal(await perms.status('location'), 'granted');
    assert.equal(await perms.canAskAgain('location'), false);
    assert.equal(await perms.status('notifications'), 'undetermined');
    assert.equal(await perms.canAskAgain('notifications'), true);
    assert.equal(await perms.status('biometrics'), 'undetermined');
    assert.equal(await perms.canAskAgain('biometrics'), false);
  });

  test('request handles grant, denial, and hardware/error fallback cleanly', async () => {
    let stopped = 0;
    setGlobal('navigator', {
      mediaDevices: {
        async getUserMedia(constraints: { video?: boolean; audio?: boolean }) {
          if (constraints.video) {
            return {
              getTracks: () => [{ stop: () => { stopped += 1; } }],
            };
          }
          throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
        },
      },
      geolocation: {
        getCurrentPosition(_ok: any, err: any) {
          err({ code: 1 });
        },
      },
    });
    setGlobal('Notification', {
      permission: 'default',
      async requestPermission() {
        return 'granted';
      },
    });

    assert.equal(await perms.request('camera'), 'granted');
    assert.equal(stopped, 1);
    assert.equal(await perms.request('microphone'), 'denied');
    assert.equal(await perms.request('location'), 'denied');
    assert.equal(await perms.request('notifications'), 'granted');

    // Non-permission media error -> restricted
    setGlobal('navigator', {
      mediaDevices: {
        async getUserMedia() {
          throw Object.assign(new Error('no device'), { name: 'NotFoundError' });
        },
      },
      geolocation: {
        getCurrentPosition(_ok: any, err: any) {
          err({ code: 2 });
        },
      },
    });
    assert.equal(await perms.request('camera'), 'restricted');
    assert.equal(await perms.request('locationAlways'), 'restricted');
  });

  test('webSpec and raw implementation both reject invalid arguments with E_ARGUMENT', async () => {
    assert.equal((await rejected(() => perms.status('invalid'))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => perms.status())).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => perms.request(123))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => perms.canAskAgain('camera', 'extra'))).code, 'E_ARGUMENT');

    assert.equal((await rejected(() => raw.Permissions.status('invalid'))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Permissions.request(null))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Permissions.canAskAgain(42))).code, 'E_ARGUMENT');
  });
});
