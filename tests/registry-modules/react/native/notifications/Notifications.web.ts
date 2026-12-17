// Notifications on the web: Web Notifications API with setTimeout scheduling and Badging API
// (navigator.setAppBadge / clearAppBadge) when supported. Spec: Notifications.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { LocalNotificationRequest, NotificationPayload, Notifications } from './Notifications.native';

type Listener = (notification: NotificationPayload) => void;

function failure(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const shown = new Map<string, Notification>();
const receiveListeners = new Set<Listener>();
const responseListeners = new Set<Listener>();
let badgeCount = 0;
let seq = 1;

function nextId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `notif-${Date.now()}-${seq++}`;
}

function deliver(id: string, request: LocalNotificationRequest): void {
  timers.delete(id);
  const payload: NotificationPayload = {
    id,
    title: request.title,
    body: request.body,
    data: request.data,
  };
  if (typeof request.badge === 'number') {
    badgeCount = Math.max(0, Math.trunc(request.badge));
  }
  if (typeof globalThis.Notification === 'function' && globalThis.Notification.permission === 'granted') {
    try {
      const n = new globalThis.Notification(request.title, {
        body: request.body,
        tag: id,
        data: request.data,
      });
      shown.set(id, n);
      n.onclick = () => {
        for (const fn of responseListeners) fn(payload);
      };
      n.onclose = () => {
        shown.delete(id);
      };
    } catch {
      // Some browser environments (e.g. mobile Chrome) disallow `new Notification()` outside a ServiceWorker.
    }
  }
  for (const fn of receiveListeners) fn(payload);
}

const web: Notifications = {
  async scheduleLocal(request) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw failure('E_ARGUMENT', 'Notifications.scheduleLocal: request must be an object');
    }
    const title = typeof request.title === 'string' ? request.title.trim() : '';
    if (!title) {
      throw failure('E_ARGUMENT', 'Notifications.scheduleLocal: title must not be empty');
    }
    if (request.delaySeconds !== undefined) {
      if (typeof request.delaySeconds !== 'number' || !Number.isFinite(request.delaySeconds) || request.delaySeconds < 0) {
        throw failure('E_ARGUMENT', 'Notifications.scheduleLocal: delaySeconds must be finite and >= 0');
      }
    }
    if (request.badge !== undefined) {
      if (typeof request.badge !== 'number' || !Number.isInteger(request.badge) || request.badge < 0) {
        throw failure('E_ARGUMENT', 'Notifications.scheduleLocal: badge must be an integer >= 0');
      }
    }
    const normalized: LocalNotificationRequest = { ...request, title };
    const id = typeof normalized.id === 'string' && normalized.id.length > 0 ? normalized.id : nextId();
    const prev = timers.get(id);
    if (prev !== undefined) clearTimeout(prev);
    const delayMs = (normalized.delaySeconds ?? 0) * 1000;
    if (delayMs > 0) {
      timers.set(
        id,
        setTimeout(() => deliver(id, normalized), delayMs),
      );
    } else {
      deliver(id, normalized);
    }
    return id;
  },
  async cancel(id) {
    if (typeof id !== 'string') {
      throw failure('E_ARGUMENT', 'Notifications.cancel: id must be a string');
    }
    const t = timers.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      timers.delete(id);
    }
    const n = shown.get(id);
    if (n) {
      n.close();
      shown.delete(id);
    }
  },
  async cancelAll() {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    for (const n of shown.values()) n.close();
    shown.clear();
  },
  async getBadgeCount() {
    return badgeCount;
  },
  async setBadgeCount(count) {
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      throw failure('E_ARGUMENT', 'Notifications.setBadgeCount: count must be an integer >= 0');
    }
    badgeCount = count;
    const nav = globalThis.navigator as
      | (Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> })
      | undefined;
    try {
      if (badgeCount > 0) await nav?.setAppBadge?.(badgeCount);
      else await nav?.clearAppBadge?.();
    } catch {
      // Badging API not supported in this browser context.
    }
  },
  async getPushToken() {
    return null;
  },
  async getDevicePushToken() {
    return null;
  },
  onTokenChange() {
    return () => {};
  },
  async getInitialResponse() {
    return null;
  },
  onReceive(emit) {
    receiveListeners.add(emit);
    return () => {
      receiveListeners.delete(emit);
    };
  },
  onResponse(emit) {
    responseListeners.add(emit);
    return () => {
      responseListeners.delete(emit);
    };
  },
};

registerWebModule('Notifications', web);
