// Native module and host-event mocking utilities for virtual component testing.
// Works uniformly across NativeModuleRegistry, invoke(), hasNative(), generated spec imports,
// Linking/Share platform APIs, and `host.on(...)` subscriptions.
import {
  __clearTestNativeModules,
  __deleteTestNativeModule,
  __dispatchTestHostEvent,
  __setTestHostEventDispatcher,
  __setTestNativeModule,
} from '../native.js';

const EVENT_NAME_RE = /^on[A-Z]/;

/** Active host-event flush scopes registered by mounted test roots (e.g. React's `root.runInput`). */
const eventScopes = new Set();

export function registerHostEventScope(scope) {
  eventScopes.add(scope);
  return () => eventScopes.delete(scope);
}

/** Tracks globalThis.native keys we modified so `restore()` leaves the global clean. */
const savedGlobalNative = new Map();
let savedGlobalNativeRoot = null;

function ensureGlobalNative() {
  if (!savedGlobalNativeRoot) {
    const existed = Object.prototype.hasOwnProperty.call(globalThis, 'native');
    const descriptor = existed ? Object.getOwnPropertyDescriptor(globalThis, 'native') : undefined;
    const isObj = existed && globalThis.native !== null && typeof globalThis.native === 'object';
    if (!isObj) {
      savedGlobalNativeRoot = { existed, descriptor, replaced: true };
      globalThis.native = {};
    } else {
      savedGlobalNativeRoot = { existed, descriptor, replaced: false };
    }
  }
  return globalThis.native;
}

function setGlobalNativeEntry(name, value) {
  const g = ensureGlobalNative();
  if (!savedGlobalNative.has(name)) {
    savedGlobalNative.set(name, {
      existed: Object.prototype.hasOwnProperty.call(g, name),
      value: g[name],
    });
  }
  if (value === null) {
    delete g[name];
  } else {
    g[name] = value;
  }
}

function restoreGlobalNativeEntry(name) {
  const saved = savedGlobalNative.get(name);
  if (!saved) return;
  savedGlobalNative.delete(name);
  if (globalThis.native && typeof globalThis.native === 'object') {
    if (saved.existed) globalThis.native[name] = saved.value;
    else delete globalThis.native[name];
  }
  if (savedGlobalNative.size === 0 && savedGlobalNativeRoot) {
    if (savedGlobalNativeRoot.replaced) {
      if (savedGlobalNativeRoot.existed && savedGlobalNativeRoot.descriptor) {
        Object.defineProperty(globalThis, 'native', savedGlobalNativeRoot.descriptor);
      } else {
        delete globalThis.native;
      }
    }
    savedGlobalNativeRoot = null;
  }
}

__setTestHostEventDispatcher((path, payload) => emitHostEvent(path, payload));

/**
 * Mock a BakeNative native module for the current test.
 *
 * - Pass an object of methods/event factories (`{ impact: () => {}, onChange: ... }`),
 *   or pass `null` to simulate the module being unavailable on the current platform.
 * - Every function member automatically records its invocations on `mock.calls[member]`.
 * - Call `mock.emit('onChange', payload)` to fire a mocked module event (`Module.onChange`).
 * - Call `mock.restore()` (or `cleanup()` / `restoreNativeMocks()`) to remove the mock.
 */
export function mockNativeModule(name, implementation) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('mockNativeModule(name, implementation): name must be a non-empty string.');
  }

  const calls = Object.create(null);

  if (implementation === null) {
    __setTestNativeModule(name, null);
    setGlobalNativeEntry(name, null);
    return {
      name,
      calls,
      clearCalls() {
        for (const k of Object.keys(calls)) calls[k].length = 0;
      },
      emit(eventName, payload) {
        emitHostEvent(`${name}.${eventName}`, payload);
      },
      restore() {
        __deleteTestNativeModule(name);
        restoreGlobalNativeEntry(name);
      },
    };
  }

  if (!implementation || typeof implementation !== 'object') {
    throw new Error(`mockNativeModule('${name}', implementation): implementation must be an object or null.`);
  }

  const wrapped = Object.create(null);
  const eventStoppers = new Set();

  for (const key of Object.keys(implementation)) {
    const member = implementation[key];
    if (typeof member === 'function') {
      calls[key] = [];
      if (EVENT_NAME_RE.test(key)) {
        // Event source: `onX(emit)` receives an emitter callback and may return an unsubscribe function.
        wrapped[key] = (emit) => {
          calls[key].push([emit]);
          const stop = member(emit);
          if (typeof stop === 'function') {
            eventStoppers.add(stop);
            return () => {
              eventStoppers.delete(stop);
              stop();
            };
          }
          return undefined;
        };
      } else {
        wrapped[key] = (...args) => {
          calls[key].push(args);
          return member(...args);
        };
      }
    } else {
      wrapped[key] = member;
    }
  }

  __setTestNativeModule(name, wrapped);
  setGlobalNativeEntry(name, wrapped);

  return {
    name,
    calls,
    clearCalls() {
      for (const k of Object.keys(calls)) calls[k].length = 0;
    },
    emit(eventName, payload) {
      emitHostEvent(`${name}.${eventName}`, payload);
    },
    restore() {
      for (const stop of [...eventStoppers]) {
        try {
          stop();
        } catch {}
      }
      eventStoppers.clear();
      __deleteTestNativeModule(name);
      restoreGlobalNativeEntry(name);
    },
  };
}

/** Remove all active native module mocks and clear host event listeners registered during tests. */
export function restoreNativeMocks() {
  __clearTestNativeModules();
  for (const name of [...savedGlobalNative.keys()]) {
    restoreGlobalNativeEntry(name);
  }
}

/** Dispatch a native -> JS host event (delivered to `host.on(name, fn)` and `Module.onX(fn)`). */
export function emitHostEvent(name, payload) {
  let run = () => __dispatchTestHostEvent(name, payload);
  for (const scope of eventScopes) {
    const inner = run;
    run = () => scope(inner);
  }
  run();
}
