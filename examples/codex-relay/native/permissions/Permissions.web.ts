// Permissions on the web: navigator.permissions.query, Notification.permission, and graceful
// fallbacks for capabilities not exposed to browsers. Spec: Permissions.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { PermissionName, Permissions, PermissionState } from './Permissions.native';

function failure(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

const VALID_PERMISSIONS: ReadonlySet<string> = new Set<PermissionName>([
  'camera',
  'photos',
  'microphone',
  'location',
  'locationAlways',
  'notifications',
  'biometrics',
  'contacts',
  'calendars',
  'bluetooth',
]);

function checkName(name: unknown, method: string): PermissionName {
  if (typeof name !== 'string' || !VALID_PERMISSIONS.has(name)) {
    throw failure('E_ARGUMENT', `Permissions.${method}: unknown permission ${JSON.stringify(name)}`);
  }
  return name as PermissionName;
}

function mapWebState(state: string | undefined): PermissionState {
  switch (state) {
    case 'granted':
      return 'granted';
    case 'denied':
      return 'denied';
    case 'prompt':
    case 'default':
      return 'undetermined';
    default:
      return 'restricted';
  }
}

async function queryBrowserPermission(descriptorName: string): Promise<PermissionState | null> {
  const perms = globalThis.navigator?.permissions;
  if (!perms || typeof perms.query !== 'function') return null;
  try {
    const result = await perms.query({ name: descriptorName as globalThis.PermissionName });
    return mapWebState(result?.state);
  } catch {
    return null;
  }
}

async function getStatus(name: PermissionName): Promise<PermissionState> {
  switch (name) {
    case 'notifications': {
      const notif = (globalThis as { Notification?: { permission?: string; requestPermission?: unknown } })
        .Notification;
      if (typeof notif?.permission === 'string') return mapWebState(notif.permission);
      if (typeof notif?.requestPermission === 'function') {
        return (await queryBrowserPermission('notifications')) ?? 'undetermined';
      }
      return 'restricted';
    }
    case 'camera':
    case 'microphone': {
      if (typeof globalThis.navigator?.mediaDevices?.getUserMedia !== 'function') {
        return 'restricted';
      }
      return (await queryBrowserPermission(name)) ?? 'undetermined';
    }
    case 'location':
    case 'locationAlways': {
      if (typeof globalThis.navigator?.geolocation?.getCurrentPosition !== 'function') {
        return 'restricted';
      }
      return (await queryBrowserPermission('geolocation')) ?? 'undetermined';
    }
    case 'photos':
      // Browsers grant access per file-picker gesture without a persistent photos permission.
      return 'granted';
    case 'biometrics':
      return typeof globalThis.PublicKeyCredential === 'function' ? 'undetermined' : 'restricted';
    case 'contacts':
    case 'calendars':
    case 'bluetooth':
      return 'restricted';
  }
}

const web: Permissions = {
  async status(name) {
    return getStatus(checkName(name, 'status'));
  },

  async request(name) {
    const valid = checkName(name, 'request');
    switch (valid) {
      case 'notifications': {
        const notif = (globalThis as { Notification?: { requestPermission?: () => Promise<string> } }).Notification;
        if (typeof notif?.requestPermission === 'function') {
          try {
            return mapWebState(await notif.requestPermission());
          } catch {
            return 'denied';
          }
        }
        return 'restricted';
      }
      case 'camera':
      case 'microphone': {
        const mediaDevices = globalThis.navigator?.mediaDevices;
        if (typeof mediaDevices?.getUserMedia !== 'function') return 'restricted';
        try {
          const stream = await mediaDevices.getUserMedia(valid === 'camera' ? { video: true } : { audio: true });
          for (const track of stream.getTracks()) track.stop();
          return 'granted';
        } catch (err) {
          const errName = (err as { name?: string } | null)?.name;
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') return 'denied';
          return 'restricted';
        }
      }
      case 'location':
      case 'locationAlways': {
        const geo = globalThis.navigator?.geolocation;
        if (typeof geo?.getCurrentPosition !== 'function') return 'restricted';
        return new Promise<PermissionState>((resolve) => {
          geo.getCurrentPosition(
            () => resolve('granted'),
            (err) => resolve(err?.code === 1 ? 'denied' : 'restricted'),
            { timeout: 10_000 },
          );
        });
      }
      default:
        return getStatus(valid);
    }
  },

  async canAskAgain(name) {
    const valid = checkName(name, 'canAskAgain');
    if (
      valid === 'biometrics' ||
      valid === 'photos' ||
      valid === 'contacts' ||
      valid === 'calendars' ||
      valid === 'bluetooth'
    ) {
      return false;
    }
    if (valid === 'notifications') {
      const notif = (globalThis as { Notification?: { requestPermission?: unknown } }).Notification;
      if (typeof notif?.requestPermission !== 'function') return false;
    }
    const state = await getStatus(valid);
    return state === 'undetermined';
  },
};

registerWebModule('Permissions', web);
