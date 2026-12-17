// Standard WHATWG AbortController and AbortSignal for native targets (Hermes has none).
// AbortSignal extends BakeEventTarget, supports `onabort` in spec registration order,
// `throwIfAborted()`, `AbortSignal.abort()`, `AbortSignal.timeout()`, and `AbortSignal.any()`.
import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import {
  ATTACH_ABORT_ALGORITHM,
  BakeEventTarget,
  CHECK_ABORT_SIGNAL_BRAND,
  createTrustedEvent,
  dispatchTrustedEvent,
  getEventHandler,
  installWebEvents,
  setEventHandler,
  setTargetGlobal,
  setTargetListenerObserver,
} from './web-events.js';

const SIGNAL_STATE = new WeakMap();
const CTRL_STATE = new WeakMap();
const SIGNAL_CONSTRUCT_KEY = Symbol('bake.abortSignal.construct');

// Maximum signed 32-bit timer delay supported without overflow in Node/V8/Hermes timers.
const MAX_TIMEOUT_CHUNK = 0x7fffffff;

const HAS_WEAK_REF = typeof WeakRef === 'function';

function resolveDOMException(g) {
  if (g && typeof g.DOMException === 'function') return g.DOMException;
  if (typeof globalThis.DOMException === 'function') return globalThis.DOMException;
  return DOMExceptionPolyfill;
}

function isAbortSignal(value) {
  return SIGNAL_STATE.has(value);
}

function getAbortState(self) {
  const st = SIGNAL_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
}

function getControllerState(self) {
  const signal = CTRL_STATE.get(self);
  if (!signal) {
    throw new TypeError('Illegal invocation');
  }
  return signal;
}

function isObserved(st) {
  return !st.aborted && (st.abortListenerCount > 0 || st.algorithms.size > 0 || st.dependentObserverCount > 0);
}

function updateTimerRef(st) {
  const handle = st.timerHandle;
  if (!handle) return;
  if (isObserved(st)) {
    if (!st.timerRefed) {
      st.timerRefed = true;
      if (typeof handle.ref === 'function') {
        handle.ref();
      }
    }
  } else if (st.timerRefed) {
    st.timerRefed = false;
    if (typeof handle.unref === 'function') {
      handle.unref();
    }
  }
}

function syncObservation(st) {
  updateTimerRef(st);
  if (!st.dependent || !st.refEntry) return;
  const nowObserved = isObserved(st);
  if (st.refEntry.observed === nowObserved) return;
  st.refEntry.observed = nowObserved;
  if (!st.sourceSignals) return;
  const delta = nowObserved ? 1 : -1;
  for (const src of st.sourceSignals) {
    const srcSt = SIGNAL_STATE.get(src);
    if (!srcSt || srcSt.aborted) continue;
    srcSt.dependentObserverCount = Math.max(0, srcSt.dependentObserverCount + delta);
    updateTimerRef(srcSt);
  }
}

const dependentRegistry =
  HAS_WEAK_REF && typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry((held) => {
        const { sourceStates, refEntry } = held;
        for (let i = 0; i < sourceStates.length; i++) {
          const srcSt = sourceStates[i];
          srcSt.dependentSignals.delete(refEntry);
          if (refEntry.observed) {
            srcSt.dependentObserverCount = Math.max(0, srcSt.dependentObserverCount - 1);
            updateTimerRef(srcSt);
          }
        }
      })
    : null;

function derefDependent(entry) {
  return HAS_WEAK_REF ? entry.ref.deref() : entry.signal;
}

function clearSignalTimer(st) {
  const handle = st.timerHandle;
  if (!handle) return;
  st.timerHandle = null;
  st.timerRefed = false;
  const g = st.globalObj;
  const clearTimer =
    g && typeof g.clearTimeout === 'function'
      ? (id) => g.clearTimeout(id)
      : typeof globalThis.clearTimeout === 'function'
        ? (id) => globalThis.clearTimeout(id)
        : null;
  if (clearTimer) {
    clearTimer(handle);
  } else if (typeof handle.unref === 'function') {
    handle.unref();
  }
}

function runAbortSteps(signal) {
  const st = SIGNAL_STATE.get(signal);
  if (!st) return;
  if (st.algorithms.size > 0) {
    const algorithms = Array.from(st.algorithms);
    st.algorithms.clear();
    for (let i = 0; i < algorithms.length; i++) {
      try {
        algorithms[i]();
      } catch (err) {
        if (typeof globalThis.console !== 'undefined' && typeof globalThis.console.error === 'function') {
          globalThis.console.error(err);
        }
      }
    }
  }
  const event = createTrustedEvent('abort');
  dispatchTrustedEvent(signal, event);
}

function signalAbort(signal, reason) {
  const st = SIGNAL_STATE.get(signal);
  if (!st || st.aborted) return;

  clearSignalTimer(st);

  const DOMEx = resolveDOMException(st.globalObj);
  const abortReason = reason === undefined ? new DOMEx('The operation was aborted.', 'AbortError') : reason;

  st.aborted = true;
  st.reason = abortReason;

  // Mark dependent signals aborted before firing any abort algorithms or events
  // (WHATWG DOM "signal abort" algorithm).
  const dependentSignalsToAbort = [];
  if (st.dependentSignals.size > 0) {
    for (const entry of st.dependentSignals) {
      const dep = derefDependent(entry);
      if (!dep) continue;
      const depSt = SIGNAL_STATE.get(dep);
      if (!depSt || depSt.aborted) continue;
      depSt.aborted = true;
      depSt.reason = abortReason;
      if (dependentRegistry && depSt.unregisterToken) {
        dependentRegistry.unregister(depSt.unregisterToken);
        depSt.unregisterToken = null;
      }
      if (depSt.sourceSignals) {
        for (const src of depSt.sourceSignals) {
          if (src !== signal) {
            const srcSt = SIGNAL_STATE.get(src);
            if (srcSt) {
              srcSt.dependentSignals.delete(depSt.refEntry);
              if (depSt.refEntry && depSt.refEntry.observed) {
                srcSt.dependentObserverCount = Math.max(0, srcSt.dependentObserverCount - 1);
                updateTimerRef(srcSt);
              }
            }
          }
        }
        depSt.sourceSignals = null;
      }
      if (depSt.refEntry) {
        depSt.refEntry.observed = false;
        depSt.refEntry = null;
      }
      dependentSignalsToAbort.push(dep);
    }
    st.dependentSignals.clear();
  }

  runAbortSteps(signal);

  for (let i = 0; i < dependentSignalsToAbort.length; i++) {
    runAbortSteps(dependentSignalsToAbort[i]);
  }
}

function scheduleTimeout(signal, remainingMs) {
  const st = SIGNAL_STATE.get(signal);
  if (!st || st.aborted) return;
  const chunk = remainingMs > MAX_TIMEOUT_CHUNK ? MAX_TIMEOUT_CHUNK : remainingMs;
  const nextRemaining = remainingMs - chunk;
  const g = st.globalObj;
  const setTimer =
    g && typeof g.setTimeout === 'function'
      ? (fn, ms) => g.setTimeout(fn, ms)
      : (fn, ms) => globalThis.setTimeout(fn, ms);
  const timer = setTimer(() => {
    st.timerHandle = null;
    st.timerRefed = false;
    if (st.aborted) return;
    if (nextRemaining > 0) {
      scheduleTimeout(signal, nextRemaining);
      return;
    }
    const DOMEx = resolveDOMException(st.globalObj);
    signalAbort(signal, new DOMEx('The operation timed out.', 'TimeoutError'));
  }, chunk);
  st.timerHandle = timer;
  if (isObserved(st)) {
    st.timerRefed = true;
  } else {
    st.timerRefed = false;
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  }
}

function setWebIdlName(ctor, name) {
  Object.defineProperty(ctor, 'name', {
    value: name,
    writable: false,
    enumerable: false,
    configurable: true,
  });
}

function makeEnumerableMethods(obj, names) {
  for (let i = 0; i < names.length; i++) {
    const key = names[i];
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc) {
      Object.defineProperty(obj, key, { ...desc, enumerable: true });
    }
  }
}

function createSignalForGlobal(globalObj) {
  const signal = new BakeAbortSignal(SIGNAL_CONSTRUCT_KEY);
  const st = SIGNAL_STATE.get(signal);
  const g = globalObj || globalThis;
  st.globalObj = g;
  setTargetGlobal(signal, g);
  return signal;
}

function defineAbortSignalStatics(targetCtor, globalObj) {
  const statics = {
    abort(reason = undefined) {
      const signal = createSignalForGlobal(globalObj);
      const st = SIGNAL_STATE.get(signal);
      const DOMEx = resolveDOMException(globalObj);
      st.aborted = true;
      st.reason = reason === undefined ? new DOMEx('The operation was aborted.', 'AbortError') : reason;
      return signal;
    },
    timeout(milliseconds) {
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'timeout' on 'AbortSignal': 1 argument required, but only 0 present.");
      }
      // Unary + runs ECMAScript ToNumber (rejects Symbol and BigInt per WebIDL).
      const num = +milliseconds;
      if (!Number.isFinite(num)) {
        throw new TypeError(
          "Failed to execute 'timeout' on 'AbortSignal': Value is outside the 'unsigned long long' value range.",
        );
      }
      const ms = Math.trunc(num);
      if (ms < 0 || ms > Number.MAX_SAFE_INTEGER) {
        throw new TypeError(
          "Failed to execute 'timeout' on 'AbortSignal': Value is outside the 'unsigned long long' value range.",
        );
      }
      const signal = createSignalForGlobal(globalObj);
      scheduleTimeout(signal, ms === 0 ? 0 : ms);
      return signal;
    },
    any(signals) {
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'any' on 'AbortSignal': 1 argument required, but only 0 present.");
      }
      // WebIDL sequence<T> rejects primitives (including strings like ""), null, and undefined
      // before accessing Symbol.iterator.
      if ((typeof signals !== 'object' && typeof signals !== 'function') || signals === null) {
        throw new TypeError(
          "Failed to execute 'any' on 'AbortSignal': The provided value cannot be converted to a sequence.",
        );
      }
      if (typeof signals[Symbol.iterator] !== 'function') {
        throw new TypeError(
          "Failed to execute 'any' on 'AbortSignal': The provided value cannot be converted to a sequence.",
        );
      }

      // Validate the entire sequence atomically BEFORE creating or wiring any dependent links.
      const list = [];
      for (const item of signals) {
        if (!isAbortSignal(item)) {
          throw new TypeError("Failed to execute 'any' on 'AbortSignal': Failed to convert value to 'AbortSignal'.");
        }
        list.push(item);
      }

      const result = createSignalForGlobal(globalObj);
      const resSt = SIGNAL_STATE.get(result);

      for (let i = 0; i < list.length; i++) {
        const sSt = SIGNAL_STATE.get(list[i]);
        if (sSt.aborted) {
          resSt.aborted = true;
          resSt.reason = sSt.reason;
          return result;
        }
      }

      resSt.dependent = true;
      const sourceSignals = new Set();
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const sSt = SIGNAL_STATE.get(s);
        if (!sSt.dependent) {
          sourceSignals.add(s);
        } else if (sSt.sourceSignals) {
          for (const src of sSt.sourceSignals) {
            const srcSt = SIGNAL_STATE.get(src);
            if (srcSt && !srcSt.aborted) {
              sourceSignals.add(src);
            }
          }
        }
      }

      resSt.sourceSignals = sourceSignals;
      if (sourceSignals.size > 0) {
        const refEntry = HAS_WEAK_REF
          ? { ref: new WeakRef(result), observed: false }
          : { signal: result, observed: false };
        resSt.refEntry = refEntry;
        const sourceStates = [];
        for (const src of sourceSignals) {
          const srcSt = SIGNAL_STATE.get(src);
          srcSt.dependentSignals.add(refEntry);
          sourceStates.push(srcSt);
        }
        if (dependentRegistry) {
          resSt.unregisterToken = refEntry;
          dependentRegistry.register(result, { sourceStates, refEntry }, refEntry);
        }
      }

      return result;
    },
  };
  Object.defineProperties(targetCtor, Object.getOwnPropertyDescriptors(statics));
}

export class BakeAbortSignal extends BakeEventTarget {
  constructor(key = undefined) {
    if (key !== SIGNAL_CONSTRUCT_KEY) {
      throw new TypeError('Illegal constructor');
    }
    super();
    const st = {
      aborted: false,
      reason: undefined,
      algorithms: new Set(),
      dependent: false,
      sourceSignals: null,
      dependentSignals: new Set(),
      refEntry: null,
      unregisterToken: null,
      abortListenerCount: 0,
      dependentObserverCount: 0,
      timerHandle: null,
      timerRefed: false,
      globalObj: globalThis,
    };
    SIGNAL_STATE.set(this, st);
    setTargetListenerObserver(this, (type, count) => {
      if (type !== 'abort') return;
      st.abortListenerCount = count;
      syncObservation(st);
    });
  }

  throwIfAborted() {
    const st = getAbortState(this);
    if (st.aborted) {
      throw st.reason;
    }
  }

  [CHECK_ABORT_SIGNAL_BRAND]() {
    return SIGNAL_STATE.has(this);
  }

  [ATTACH_ABORT_ALGORITHM](fn) {
    const st = getAbortState(this);
    st.algorithms.add(fn);
    syncObservation(st);
    return () => {
      if (st.algorithms.delete(fn)) {
        syncObservation(st);
      }
    };
  }
}

const AbortSignalAccessors = {
  get aborted() {
    return getAbortState(this).aborted;
  },
  get reason() {
    return getAbortState(this).reason;
  },
  get onabort() {
    getAbortState(this);
    return getEventHandler(this, 'abort');
  },
  set onabort(value) {
    getAbortState(this);
    setEventHandler(this, 'abort', value);
  },
};

Object.defineProperties(BakeAbortSignal.prototype, {
  ...Object.getOwnPropertyDescriptors(AbortSignalAccessors),
  [Symbol.toStringTag]: {
    value: 'AbortSignal',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});
setWebIdlName(BakeAbortSignal, 'AbortSignal');
makeEnumerableMethods(BakeAbortSignal.prototype, ['throwIfAborted']);
defineAbortSignalStatics(BakeAbortSignal, globalThis);

export class BakeAbortController {
  constructor() {
    const signal = createSignalForGlobal(globalThis);
    CTRL_STATE.set(this, signal);
  }

  abort(reason = undefined) {
    const signal = getControllerState(this);
    signalAbort(signal, reason);
  }
}

const AbortControllerAccessors = {
  get signal() {
    return getControllerState(this);
  },
};

Object.defineProperties(BakeAbortController.prototype, {
  ...Object.getOwnPropertyDescriptors(AbortControllerAccessors),
  [Symbol.toStringTag]: {
    value: 'AbortController',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});
setWebIdlName(BakeAbortController, 'AbortController');
makeEnumerableMethods(BakeAbortController.prototype, ['abort']);

/**
 * Install `AbortController` and `AbortSignal` (along with their `DOMException` and `EventTarget`
 * prerequisites when missing) on `g` when missing (or `force: true`).
 */
export function installWebAbort(g, { force = false } = {}) {
  // Never force-overwrite existing DOMException / EventTarget globals when installing Abort APIs.
  installDOMException(g, { force: false });
  installWebEvents(g, { force: false });

  const define = (name, value) => {
    if (force || typeof g[name] === 'undefined') {
      Object.defineProperty(g, name, {
        value,
        writable: true,
        configurable: true,
        enumerable: false,
      });
    }
  };

  let SignalCtor = BakeAbortSignal;
  let ControllerCtor = BakeAbortController;

  if (g !== globalThis) {
    function ScopedAbortSignal() {
      throw new TypeError('Illegal constructor');
    }
    Object.setPrototypeOf(ScopedAbortSignal, typeof g.EventTarget === 'function' ? g.EventTarget : BakeEventTarget);
    Object.defineProperties(ScopedAbortSignal, {
      name: {
        value: 'AbortSignal',
        writable: false,
        enumerable: false,
        configurable: true,
      },
      length: {
        value: 0,
        writable: false,
        enumerable: false,
        configurable: true,
      },
      prototype: {
        value: BakeAbortSignal.prototype,
        writable: false,
        enumerable: false,
        configurable: false,
      },
    });
    defineAbortSignalStatics(ScopedAbortSignal, g);

    const ScopedAbortController = new Proxy(BakeAbortController, {
      construct(_target, args, newTarget) {
        const controller = Reflect.construct(BakeAbortController, args, newTarget);
        const signal = CTRL_STATE.get(controller);
        if (signal) {
          const st = SIGNAL_STATE.get(signal);
          if (st) st.globalObj = g;
          setTargetGlobal(signal, g);
        }
        return controller;
      },
    });

    SignalCtor = ScopedAbortSignal;
    ControllerCtor = ScopedAbortController;
  }

  define('AbortSignal', SignalCtor);
  define('AbortController', ControllerCtor);
  return {
    AbortController: g.AbortController,
    AbortSignal: g.AbortSignal,
  };
}
