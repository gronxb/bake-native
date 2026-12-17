// Web, webSpec glue, event refcounting, push.ts, expo-push-service.ts, and hasNative() tests
// for registry/modules/notifications.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { NativeModuleRegistry, hasNative, registerWebModule, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';
import { ExpoPushServiceAdapter } from '../../../registry/modules/notifications/expo-push-service.ts';
import { createPushNotifications } from '../../../registry/modules/notifications/push.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = join(repo, 'registry/modules/notifications');
const specFile = 'Notifications.native.ts';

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

let notifications: any;
let origWebImpl: any;
const origNotificationDesc = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origFetchDesc = Object.getOwnPropertyDescriptor(globalThis, 'fetch');

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function restoreGlobals() {
  for (const [name, desc] of [
    ['Notification', origNotificationDesc],
    ['navigator', origNavigatorDesc],
    ['fetch', origFetchDesc],
  ] as const) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete (globalThis as any)[name];
  }
}

async function rejected(fn: () => Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await fn();
  } catch (e: any) {
    return { code: e?.code, message: e?.message };
  }
  assert.fail('expected rejection');
}

beforeAll(async () => {
  assert.equal(hasNative('Notifications'), false);
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/notifications/Notifications.web.ts');
  origWebImpl = raw.Notifications;
  notifications = NativeModuleRegistry.getEnforcing('Notifications');
});

afterEach(async () => {
  if (origWebImpl) registerWebModule('Notifications', origWebImpl);
  await notifications.cancelAll();
  await notifications.setBadgeCount(0);
  restoreGlobals();
  vi.useRealTimers();
});

describe('Notifications on web', () => {
  test('hasNative reports module and members after registration', () => {
    assert.equal(hasNative('Notifications'), true);
    for (const member of [
      'scheduleLocal',
      'cancel',
      'cancelAll',
      'getBadgeCount',
      'setBadgeCount',
      'getPushToken',
      'getDevicePushToken',
      'onTokenChange',
      'getInitialResponse',
      'onReceive',
      'onResponse',
    ]) {
      assert.equal(hasNative(`Notifications.${member}`), true, member);
    }
    assert.equal(hasNative('Notifications.unknown'), false);
  });

  test('immediate schedule delivers to onReceive, creates Web Notification when granted, and triggers onResponse on click', async () => {
    const created: any[] = [];
    class FakeNotification {
      static permission = 'granted';
      title: string;
      options: any;
      onclick: (() => void) | null = null;
      onclose: (() => void) | null = null;
      closed = false;
      constructor(title: string, options: any) {
        this.title = title;
        this.options = options;
        created.push(this);
      }
      close() {
        this.closed = true;
        this.onclose?.();
      }
    }
    setGlobal('Notification', FakeNotification);

    const received: any[] = [];
    const responses: any[] = [];
    const stopR1 = notifications.onReceive((n: any) => received.push(['a', n]));
    const stopR2 = notifications.onReceive((n: any) => received.push(['b', n]));
    const stopResp = notifications.onResponse((n: any) => responses.push(n));

    const id = await notifications.scheduleLocal({
      id: 'welcome-1',
      title: '  Welcome  ',
      body: 'Hello there',
      badge: 4,
      data: { route: '/inbox' },
    });

    assert.equal(id, 'welcome-1');
    assert.equal(await notifications.getBadgeCount(), 4);
    assert.equal(received.length, 2);
    assert.deepEqual(received[0][1], {
      id: 'welcome-1',
      title: 'Welcome',
      body: 'Hello there',
      data: { route: '/inbox' },
    });

    assert.equal(created.length, 1);
    assert.equal(created[0].title, 'Welcome');
    created[0].onclick?.();
    assert.equal(responses.length, 1);
    assert.equal(responses[0].id, 'welcome-1');

    await notifications.cancel('welcome-1');
    assert.equal(created[0].closed, true);

    stopR1();
    await notifications.scheduleLocal({ id: 'welcome-2', title: 'Second' });
    assert.equal(received.length, 3, 'remaining listener still receives events');
    assert.equal(received[2][0], 'b');

    stopR2();
    stopResp();
    await notifications.scheduleLocal({ id: 'welcome-3', title: 'Third' });
    assert.equal(received.length, 3, 'no listener receives events after last unsubscribe');
  });

  test('throwing Web Notification constructor does not crash scheduleLocal', async () => {
    class ThrowingNotification {
      static permission = 'granted';
      constructor() {
        throw new TypeError('Illegal constructor');
      }
    }
    setGlobal('Notification', ThrowingNotification);

    const received: any[] = [];
    const stop = notifications.onReceive((n: any) => received.push(n));
    const id = await notifications.scheduleLocal({ title: 'Safe' });
    stop();
    assert.ok(id.length > 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].title, 'Safe');
  });

  test('delayed schedule delivers after timeout and cancel/cancelAll abort pending timers', async () => {
    vi.useFakeTimers();
    setGlobal('Notification', undefined);

    const received: any[] = [];
    const stop = notifications.onReceive((n: any) => received.push(n));

    const id1 = await notifications.scheduleLocal({ id: 'later', title: 'Later', delaySeconds: 5, badge: 2 });
    const id2 = await notifications.scheduleLocal({ id: 'soon', title: 'Soon', delaySeconds: 2, badge: 1 });
    await notifications.cancel(id1);

    assert.equal(received.length, 0);
    assert.equal(await notifications.getBadgeCount(), 0);

    await vi.advanceTimersByTimeAsync(2000);
    assert.equal(received.length, 1);
    assert.equal(received[0].id, id2);
    assert.equal(await notifications.getBadgeCount(), 1);

    await vi.advanceTimersByTimeAsync(5000);
    assert.equal(received.length, 1, 'cancelled notification never fires');

    await notifications.scheduleLocal({ id: 'a', title: 'A', delaySeconds: 3 });
    await notifications.scheduleLocal({ id: 'b', title: 'B', delaySeconds: 3 });
    await notifications.cancelAll();
    await vi.advanceTimersByTimeAsync(5000);
    assert.equal(received.length, 1);

    stop();
  });

  test('badge count calls Badging API when present and push token methods return null on web', async () => {
    const calls: string[] = [];
    setGlobal('navigator', {
      async setAppBadge(n: number) {
        calls.push(`set:${n}`);
      },
      async clearAppBadge() {
        calls.push('clear');
      },
    });

    await notifications.setBadgeCount(5);
    assert.equal(await notifications.getBadgeCount(), 5);
    await notifications.setBadgeCount(0);
    assert.equal(await notifications.getBadgeCount(), 0);
    assert.deepEqual(calls, ['set:5', 'clear']);

    assert.equal(await notifications.getPushToken(), null);
    assert.equal(await notifications.getDevicePushToken(), null);
    assert.equal(await notifications.getInitialResponse(), null);
    const stopTok = notifications.onTokenChange(() => {});
    stopTok();
  });

  test('webSpec and raw implementation reject invalid arguments with E_ARGUMENT', async () => {
    assert.equal((await rejected(() => notifications.scheduleLocal({ title: '   ' }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.scheduleLocal({ title: 'ok', delaySeconds: -0.5 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.scheduleLocal({ title: 'ok', delaySeconds: NaN }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.scheduleLocal({ title: 'ok', delaySeconds: Infinity }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.scheduleLocal({ title: 'ok', badge: -1 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.scheduleLocal({ title: 'ok', badge: 1.5 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.setBadgeCount(-1))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.setBadgeCount(1.2))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => notifications.cancel(123))).code, 'E_ARGUMENT');

    assert.equal((await rejected(() => raw.Notifications.scheduleLocal(null))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Notifications.scheduleLocal({ title: 123 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Notifications.setBadgeCount('3'))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Notifications.cancel(42))).code, 'E_ARGUMENT');
  });
});

describe('ExpoPushServiceAdapter and createPushNotifications', () => {
  test('ExpoPushServiceAdapter validates projectId, sends expected payload, and validates token format', async () => {
    assert.throws(() => ExpoPushServiceAdapter({ projectId: '   ' }), /project ID/);
    assert.throws(() => ExpoPushServiceAdapter({ projectId: null as any }), /project ID/);

    let capturedUrl = '';
    let capturedBody: any = null;
    setGlobal('fetch', async (url: string, init: any) => {
      capturedUrl = url;
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async json() {
          return { data: { expoPushToken: 'ExponentPushToken[abc123XYZ]' } };
        },
      };
    });

    const adapter = ExpoPushServiceAdapter({ projectId: 'proj-1' });
    const token = await adapter.getPushToken({
      transport: 'apns',
      data: 'deadbeef',
      installationId: 'UPPER-UUID',
      appId: 'com.example.app',
      development: true,
    });

    assert.equal(token, 'ExponentPushToken[abc123XYZ]');
    assert.equal(capturedUrl, 'https://exp.host/--/api/v2/push/getExpoPushToken');
    assert.deepEqual(capturedBody, {
      type: 'apns',
      deviceId: 'upper-uuid',
      development: true,
      appId: 'com.example.app',
      deviceToken: 'deadbeef',
      projectId: 'proj-1',
    });

    // HTTP failure fails closed
    setGlobal('fetch', async () => ({ ok: false, status: 503 }));
    await assert.rejects(() => adapter.getPushToken({
      transport: 'fcm',
      data: 'tok',
      installationId: 'id',
      appId: 'app',
      development: false,
    }), /failed \(503\)/);

    // Malformed token fails closed
    setGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      async json() {
        return { data: { expoPushToken: 'not-a-valid-token' } };
      },
    }));
    await assert.rejects(() => adapter.getPushToken({
      transport: 'fcm',
      data: 'tok',
      installationId: 'id',
      appId: 'app',
      development: false,
    }), /Invalid Expo push token/);
  });

  test('createPushNotifications fails closed when device push token is unavailable and delegates when available', async () => {
    const provider = {
      async getPushToken(device: any) {
        return `provider:${device.transport}:${device.data}`;
      },
    };
    const push = createPushNotifications({ provider });

    // On web, getDevicePushToken returns null -> fails closed
    await assert.rejects(() => push.getPushToken(), /unavailable in this build/);

    // When native module returns a DevicePushToken -> delegates to provider
    const orig = raw.Notifications;
    registerWebModule('Notifications', {
      ...orig,
      async getDevicePushToken() {
        return {
          transport: 'apns',
          data: 'hextoken',
          installationId: 'inst-1',
          appId: 'com.example.app',
          development: false,
        };
      },
    });
    assert.equal(await push.getPushToken(), 'provider:apns:hextoken');

    // When module itself is unavailable -> fails closed
    const getSpy = vi.spyOn(NativeModuleRegistry, 'get').mockReturnValueOnce(null);
    await assert.rejects(() => push.getPushToken(), /unavailable in this build/);
    getSpy.mockRestore();
    registerWebModule('Notifications', orig);
  });
});
