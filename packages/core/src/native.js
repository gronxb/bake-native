// Native modules: host functions invoked through the internal JSI bridge (`globalThis.__bn`, or
// `globalThis.__bnModules` on embedded/test hosts). Calls are synchronous; `AsyncFunction`s return
// Promises. No global `native` property is ever installed.
//
//   import { NativeModuleRegistry, host } from '@bake-native/core';
//   import { Haptics } from '../native/haptics/Haptics.native';
//   Haptics.impact('light');
//   const platform = NativeModuleRegistry.get<PlatformModule>('Platform');
//   const off = host.on('deeplink', (url) => …);       // native -> JS: a host event
//   const stop = Battery.onChange((level) => …);        // a module's event (spec: onX(listener))
//
// Events (`onX(listener: (value: T) => void): Unsubscribe` in a spec): the host installs
// `native.M.onX(active)`, which starts (true) or stops (false) the module's native source; the
// values arrive as the host event `M.onX`. Here `native.M.onX(listener)` counts the listeners of
// each event: the first one starts the source, the last unsubscribe stops it, so the native side
// subscribes once however many listeners there are. On the web the module's own `onX(emit)`
// (registerWebModule) is started the same way, once, and returns its own unsubscribe.
//
// Typed by the generated declarations (`bake native types`). On the web there is no host: members
// throw E_UNAVAILABLE unless a web implementation is registered with `registerWebModule`.

import { recordRead } from './first-screen.js';
export { ModuleDefinition, NativeModule } from './module-definition.js';

// Direct module table installed by legacy/embedded/probe hosts (`globalThis.__bnModules`),
// captured once if already present and also checked dynamically for test/probe environments.
const ASYNC_MODULE_METHODS = {
  Clipboard: { writeText: 1, setString: 1, readText: 1, getString: 1 },
  Linking: { getInitialURL: 1, canOpenURL: 1, openURL: 1, openSettings: 1, openNotificationSettings: 1 },
  Share: { share: 1 },
  Storage: { get: 1, getItem: 1, set: 1, setItem: 1, remove: 1, removeItem: 1, clear: 1, keys: 1 },
  Platform: { delay: 1 },
  BakeDialogs: { alert: 1, confirm: 1, prompt: 1, showAlert: 1 },
};

let cachedSignalBn = null;
let cachedSignalModules = new Map();

/**
 * Whether the host has `key`. A module that is only a handler in the app has no list, so it has every name. A phone app
 * from 0.13.0 has no lists at all; for that one the build says which members came later.
 */
function hostHas(name, key) {
  if (globalThis.__bnAllowUnregisteredModules === true) return true;
  const lists = globalThis.__bnAllowedMethods;
  if (!lists) return typeof __BAKE_NEW_MEMBERS__ === 'undefined' || !__BAKE_NEW_MEMBERS__[name]?.includes(key);
  return !Array.isArray(lists[name]) || lists[name].includes(key);
}

function signalHostModule(name) {
  const bn = globalThis.__bn;
  if (!bn || typeof bn.invokeModule !== 'function') return undefined;
  const allowUnregistered = globalThis.__bnAllowUnregisteredModules === true;
  const allowedList = globalThis.__bnAllowedModules;
  if (Array.isArray(allowedList) && !allowUnregistered && !allowedList.includes(name)) {
    return undefined;
  }
  if (cachedSignalBn !== bn) {
    cachedSignalBn = bn;
    cachedSignalModules = new Map();
  }
  let mod = cachedSignalModules.get(name);
  if (mod) return mod;
  const methodCache = Object.create(null);
  const hasAllowedMethod = (key) => {
    const modConsts = globalThis.__bnModuleConstants?.[name];
    if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, key)) return true;
    const failed = globalThis.__bnFailedConstants?.[name];
    if (Array.isArray(failed) && failed.includes(key)) return true;
    return hostHas(name, key);
  };
  mod = new Proxy(Object.create(null), {
    get(_, key) {
      if (typeof key !== 'string' || inert(key)) return undefined;
      const modConsts = globalThis.__bnModuleConstants?.[name];
      if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, key)) return modConsts[key];
      const failed = globalThis.__bnFailedConstants?.[name];
      if (Array.isArray(failed) && failed.includes(key)) return bn.invokeModule(name, key, []);
      if (!hostHas(name, key)) return undefined;
      if (!methodCache[key]) {
        const isAsync = Boolean(ASYNC_MODULE_METHODS[name]?.[key]);
        methodCache[key] = function () {
          const args = Array.prototype.slice.call(arguments);
          if (isAsync) {
            try {
              const r = bn.invokeModule(name, key, args);
              return r && typeof r.then === 'function' ? r : Promise.resolve(r);
            } catch (err) {
              return Promise.reject(err);
            }
          }
          return bn.invokeModule(name, key, args);
        };
      }
      return methodCache[key];
    },
    has(_, key) {
      return typeof key === 'string' && !inert(key) && hasAllowedMethod(key);
    },
    ownKeys() {
      const keys = new Set();
      const modConsts = globalThis.__bnModuleConstants?.[name];
      if (modConsts) for (const k of Object.keys(modConsts)) keys.add(k);
      const allowedMethods = globalThis.__bnAllowedMethods?.[name];
      if (Array.isArray(allowedMethods)) for (const k of allowedMethods) keys.add(k);
      const failed = globalThis.__bnFailedConstants?.[name];
      if (Array.isArray(failed)) for (const k of failed) keys.add(k);
      return [...keys];
    },
    getOwnPropertyDescriptor(_, key) {
      if (typeof key !== 'string' || inert(key) || !hasAllowedMethod(key)) return undefined;
      const modConsts = globalThis.__bnModuleConstants?.[name];
      if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, key)) {
        return { enumerable: true, configurable: true, writable: false, value: modConsts[key] };
      }
      return { enumerable: true, configurable: true, writable: false, value: mod[key] };
    },
  });
  cachedSignalModules.set(name, mod);
  return mod;
}

function hostInstalled() {
  return Boolean(globalThis.__bnModules || typeof globalThis.__bn?.invokeModule === 'function');
}

function hostModule(name) {
  if (globalThis.__bnModules) return globalThis.__bnModules[name];
  return signalHostModule(name);
}

function knownHostModuleNames() {
  const names = new Set();
  if (globalThis.__bnModules && typeof globalThis.__bnModules === 'object') {
    for (const k of Object.keys(globalThis.__bnModules)) names.add(k);
  }
  if (Array.isArray(globalThis.__bnAllowedModules)) {
    for (const k of globalThis.__bnAllowedModules) names.add(k);
  }
  return [...names];
}

const webModules = new Map();
/** Test-only overrides registered by `@bake-native/testing-*` (`mockNativeModule`). */
const testMocks = (globalThis[Symbol.for('bake.test.mocks')] ??= new Map());
const TEST_UNAVAILABLE = Symbol.for('bake.test.unavailable');

function error(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const inert = (key) => typeof key === 'symbol' || key === 'then' || key === 'toJSON' || key === '$$typeof';

/** First-party modules (compat.ts FIRST_PARTY_MODULES): every host has them. */
const FIRST_PARTY = ['Clipboard', 'Linking', 'Share'];

// bake build defines __BAKE_TARGET__; a plain bundler or node is the web. A native bundle drops
// the web glue's hook (it never loads the glue).
const WEB = typeof __BAKE_TARGET__ === 'undefined' || __BAKE_TARGET__ === 'web';
const webSpecs = new Map();
const checked = new WeakMap();

function lookup(name) {
  if (testMocks.has(name)) {
    const mocked = testMocks.get(name);
    return mocked === TEST_UNAVAILABLE ? undefined : mocked;
  }
  const hostMod = hostModule(name);
  if (WEB && !hostMod && webSpecs.has(name) && webModules.has(name)) {
    // The web module as its spec's glue wraps it: calls check their arguments (native-args.js).
    const impl = webModules.get(name);
    let w = checked.get(impl);
    if (!w) checked.set(impl, (w = webSpecs.get(name)(impl)));
    return w;
  }
  return hostMod ?? webModules.get(name);
}

function missingModule(name) {
  const hasHost = hostInstalled();
  if (!hasHost && typeof globalThis.__host === 'object') {
    // A runtime without host modules: the build-time snapshot bake (bake build --bake).
    return error(
      `native.${name} is not installed in this runtime (the snapshot bake runs without native modules: keep native calls out of render, e.g. in effects or handlers, or guard them with hasNative('${name}'))`,
      'E_UNAVAILABLE',
    );
  }
  if (!hasHost) {
    return error(
      `native.${name} is not available on web (register one with registerWebModule('${name}', {...}))`,
      'E_UNAVAILABLE',
    );
  }
  const known = knownHostModuleNames().join(', ') || 'none';
  // A first-party module is linked only when the app's build registration includes it.
  const firstParty = FIRST_PARTY.includes(name)
    ? `; ${name} is a first-party module the host links through the registration \`bake build\` generates (BakeNativeAppModules): rebuild the app and pass \`BakeNativeAppModules.modules()\` to the host view (Android: register it) (guides/system-modules)`
    : '';
  return error(`native.${name} is not registered on this host (registered: ${known})${firstParty}`, 'E_UNKNOWN_MODULE');
}

// Keep class methods and dynamic host proxies, but don't expose inherited Object built-ins on web.
const hasMember = (name, module, key) =>
  key in Object.prototype && webModules.has(name) && !hostModule(name) ? Object.hasOwn(module, key) : key in module;

/** For the text of an error. `Object.keys` would read every constant, and one can throw its own error. */
const memberNames = (module) =>
  Reflect.ownKeys(module)
    .filter((key) => typeof key === 'string')
    .join(', ') || 'nothing';

const moduleProxies = new Map();
function moduleProxy(name, nullIfMissing) {
  let proxy = nullIfMissing ? undefined : moduleProxies.get(name);
  if (!proxy) {
    proxy = new Proxy(
      {},
      {
        get(_, key) {
          if (key === Symbol.toStringTag) return 'NativeModule';
          if (inert(key)) return undefined;
          // While baking (no native modules): recorded, and a member that does nothing.
          if (recordRead(`native.${name}.${String(key)}`)) return () => undefined;
          const m = lookup(name);
          if (!m) throw missingModule(name);
          // Older signal hosts without a method list synthesize a callable for any unknown key.
          if (nullIfMissing?.includes(key)) {
            if (!hasMember(name, m, key)) return null;
            const value = m[key];
            return typeof value === 'function' ? null : (value ?? null);
          }
          if (!hasMember(name, m, key)) {
            throw error(`native.${name} has no member "${String(key)}" (has: ${memberNames(m)})`, 'E_UNKNOWN_FUNCTION');
          }
          if (EVENT.test(key) && typeof m[key] === 'function') return eventMember(name, key);
          return m[key];
        },
        has(_, key) {
          if (recordRead(`hasNative('${name}.${String(key)}')`)) return false;
          const m = lookup(name);
          return !!m && hasMember(name, m, key);
        },
        ownKeys() {
          if (recordRead(`Reflect.ownKeys(native.${name})`)) return [];
          return Reflect.ownKeys(lookup(name) ?? {});
        },
        getOwnPropertyDescriptor(_, key) {
          if (recordRead(`hasNative('${name}.${String(key)}')`)) return undefined;
          const m = lookup(name);
          return m ? Reflect.getOwnPropertyDescriptor(m, key) : undefined;
        },
      },
    );
    if (!nullIfMissing) moduleProxies.set(name, proxy);
  }
  return proxy;
}

// --- module events ---
/** An event member's name (`onChange`): the spec parser allows no other member named so. */
const EVENT = /^on[A-Z]/;
/** Per event path (`M.onX`): { count, stop } of its native source. */
const events = new Map();
const eventMembers = new Map();

/** `native.M.onX(listener)`: adds a listener; the first starts the module's source. */
function eventMember(name, key) {
  const path = `${name}.${key}`;
  let fn = eventMembers.get(path);
  if (fn) return fn;
  fn = (listener) => {
    if (typeof listener !== 'function')
      throw error(`native.${path}: expected a listener function, got ${typeof listener}`, 'E_ARGUMENT');
    let state = events.get(path);
    if (!state) events.set(path, (state = { count: 0, stop: null }));
    const off = host.on(path, listener);
    if (state.count === 0) {
      try {
        state.stop = startEvent(name, key, path);
      } catch (e) {
        off();
        throw e;
      }
    }
    state.count++;
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      off();
      if (--state.count === 0) {
        const stop = state.stop;
        state.stop = null;
        stop?.();
      }
    };
  };
  eventMembers.set(path, fn);
  return fn;
}

/** Starts event `path`'s source once; returns what stops it. */
function startEvent(name, key, path) {
  if (testMocks.has(name)) {
    const mocked = testMocks.get(name);
    if (!mocked || mocked === TEST_UNAVAILABLE) return null;
    const stop = mocked[key]((value) => {
      if (testHostEventDispatcher) testHostEventDispatcher(path, value);
      else dispatchHostEvent(path, value);
    });
    return typeof stop === 'function' ? stop : null;
  }
  const mod = hostModule(name);
  if (mod) {
    mod[key](true);
    return () => mod[key](false);
  }
  // The web implementation: onX(emit) -> unsubscribe.
  const stop = webModules.get(name)[key]((value) => dispatchHostEvent(path, value));
  return typeof stop === 'function' ? stop : null;
}

let testHostEventDispatcher = null;

/** Register a test-harness host-event dispatcher so mocked module `onX(emit)` callbacks run in test scopes. */
export function __setTestHostEventDispatcher(fn) {
  testHostEventDispatcher = fn ?? null;
}

/** The listeners of a web module's event (native ones are called by the host runtime). */
function dispatchHostEvent(name, payload) {
  for (const handler of [...(globalThis.__bakeHostListeners?.get(name) ?? [])]) {
    try {
      handler(payload);
    } catch (e) {
      setTimeout(() => {
        throw e;
      });
    }
  }
}

/** The number of listeners of each running event (`{ 'M.onX': 2 }`): for tests. */
export function __eventListenerCounts() {
  return Object.fromEntries([...events].filter(([, s]) => s.count > 0).map(([p, s]) => [p, s.count]));
}

/** Register or override a native module in the virtual test harness (`null` marks it unavailable). */
export function __setTestNativeModule(name, impl) {
  testMocks.set(name, impl === null ? TEST_UNAVAILABLE : impl);
}

/** Remove one native module test override and clean up its event refcounts. */
export function __deleteTestNativeModule(name) {
  testMocks.delete(name);
  const prefix = `${name}.`;
  for (const [path, state] of [...events.entries()]) {
    if (!path.startsWith(prefix)) continue;
    events.delete(path);
    try {
      state.stop?.();
    } catch {}
    globalThis.__bakeHostListeners?.delete(path);
  }
  for (const path of [...eventMembers.keys()]) {
    if (path.startsWith(prefix)) eventMembers.delete(path);
  }
}

/** Clear all native module test overrides and reset cached event listener states. */
export function __clearTestNativeModules() {
  testMocks.clear();
  for (const [, state] of events) {
    try {
      state.stop?.();
    } catch {}
  }
  events.clear();
  eventMembers.clear();
}

/** Dispatch a synthetic host/module event synchronously (rethrowing listener errors in tests). */
export function __dispatchTestHostEvent(name, payload) {
  for (const handler of [...(globalThis.__bakeHostListeners?.get(name) ?? [])]) {
    handler(payload);
  }
}

const noop = () => undefined;
const noopEvent = () => noop;
const noopProxies = new Map();
function noopModuleProxy(name) {
  let proxy = noopProxies.get(name);
  if (!proxy) {
    proxy = new Proxy(
      {},
      {
        get(_, key) {
          if (key === Symbol.toStringTag) return 'NativeModule';
          if (inert(key)) return undefined;
          if (recordRead(`native.${name}.${String(key)}`)) return () => undefined;
          if (lookup(name)) return moduleProxy(name)[key];
          return EVENT.test(key) ? noopEvent : noop;
        },
        has(_, key) {
          if (recordRead(`hasNative('${name}.${String(key)}')`)) return false;
          const m = lookup(name);
          return !!m && hasMember(name, m, key);
        },
        ownKeys() {
          if (recordRead(`Reflect.ownKeys(native.${name})`)) return [];
          return Reflect.ownKeys(lookup(name) ?? {});
        },
        getOwnPropertyDescriptor(_, key) {
          if (recordRead(`hasNative('${name}.${String(key)}')`)) return undefined;
          const m = lookup(name);
          return m ? Reflect.getOwnPropertyDescriptor(m, key) : undefined;
        },
      },
    );
    noopProxies.set(name, proxy);
  }
  return proxy;
}

export const NativeModuleRegistry = {
  get(name) {
    if (recordRead(`hasNative('${name}')`) || !lookup(name)) return null;
    return moduleProxy(name);
  },
  getEnforcing(name, options) {
    const unsupported = options?.unsupported;
    const nullIfMissing = options?.nullIfMissing;
    if (nullIfMissing !== undefined && !Array.isArray(nullIfMissing)) {
      throw error('nullIfMissing requires an array of constant names', 'E_ARGUMENT');
    }
    if (unsupported !== undefined && unsupported !== 'throw' && unsupported !== 'noop') {
      throw error(
        `NativeModuleRegistry.getEnforcing('${name}'): unsupported must be 'throw' or 'noop', got ${JSON.stringify(unsupported)}`,
        'E_ARGUMENT',
      );
    }
    // A required handle can be imported during a bake or prefetch probe.
    // Its first member read still trips the bake trap (or checks host registration during probe).
    if (globalThis.__bakeBaking) return moduleProxy(name);
    if (!lookup(name)) {
      if (unsupported === 'noop') return noopModuleProxy(name);
      if (globalThis.__bakePrefetchProbe) return moduleProxy(name);
      throw missingModule(name);
    }
    return moduleProxy(name, nullIfMissing);
  },
};

/** Call a module member by string name without a generated declaration. */
export function invoke(module, method, ...args) {
  return moduleProxy(module)[method](...args);
}

/** `hasNative('Haptics')`, `hasNative('Haptics.impact')`. */
export function hasNative(path) {
  // While baking (no native modules): recorded, since the device may have it: a first screen
  // must not depend on what the host installed.
  if (recordRead(`hasNative('${path}')`)) return false;
  const [mod, member] = String(path).split('.');
  const m = lookup(mod);
  return member === undefined ? !!m : !!m && hasMember(mod, m, member);
}

/** Web implementation of a module (used only where the host installed none, i.e. on the web). */
export function registerWebModule(moduleOrName, impl) {
  if (typeof moduleOrName === 'string') {
    webModules.set(moduleOrName, impl);
    return;
  }
  const { name, members } = moduleOrName.definition();
  const bound = Object.create(null);
  for (const key of Object.keys(members)) bound[key] = members[key].bind(moduleOrName);
  webModules.set(name, bound);
}

/** Generated web glue (`<Name>Spec.js`): `wrap(impl)` is the module as JS calls it. */
export function checkWebModule(name, wrap) {
  webSpecs.set(name, wrap);
}

// --- host events ---
export const host = {
  /** Subscribes to `root.send(name, payload)`; returns an unsubscribe function. */
  on(name, handler) {
    const listeners = (globalThis.__bakeHostListeners ??= new Map());
    let set = listeners.get(name);
    if (!set) listeners.set(name, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  },
  /** Root component props passed by the host (`launch(bundle, props:)`). Not in the first
   *  render, which is baked without them: give the root component parameter defaults instead,
   *  which the host's props replace right after the first commit. */
  get props() {
    // While baking: recorded (the bake fails with every such read) and empty.
    if (globalThis.__bakeBaking) {
      // Each key read is recorded by name (host.props.<key>); the props are empty.
      return new Proxy(
        {},
        { get: (_, key) => (typeof key === 'string' && recordRead(`host.props.${key}`), undefined) },
      );
    }
    return globalThis.__bakeInitialProps ?? {};
  },
};
