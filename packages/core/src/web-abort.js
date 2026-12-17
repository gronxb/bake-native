// Standard WHATWG AbortController and AbortSignal for native targets (Hermes has none).
// AbortSignal extends BakeEventTarget, supports `onabort` in spec registration order,
// `throwIfAborted()`, `AbortSignal.abort()`, `AbortSignal.timeout()`, and `AbortSignal.any()`.
import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import {
  ATTACH_ABORT_ALGORITHM,
  BakeEventTarget,
  createTrustedEvent,
  dispatchTrustedEvent,
  getEventHandler,
  installWebEvents,
  setEventHandler,
} from './web-events.js';

const ABORT_STATE = Symbol('bake.abortSignal');
const CONTROLLER_STATE = Symbol('bake.abortController');
const SIGNAL_CONSTRUCT_KEY = Symbol('bake.abortSignal.construct');
const TIMEOUT_SCHEDULER = Symbol('bake.abortSignal.timeoutScheduler');

// Maximum signed 32-bit timer delay supported without overflow in Node/V8/Hermes timers.
const MAX_TIMEOUT_CHUNK = 0x7fffffff;

function isAbortSignal(value) {
  return value != null && typeof value === 'object' && ABORT_STATE in value;
}

function getAbortState(self) {
  if (!isAbortSignal(self)) {
    throw new TypeError('Illegal invocation');
  }
  return self[ABORT_STATE];
}

function getControllerState(self) {
  if (self == null || typeof self !== 'object' || !(CONTROLLER_STATE in self)) {
    throw new TypeError('Illegal invocation');
  }
  return self[CONTROLLER_STATE];
}

function runAbortSteps(signal) {
  const st = signal[ABORT_STATE];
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
  const st = signal[ABORT_STATE];
  if (st.aborted) return;

  const abortReason =
    reason === undefined ? new DOMExceptionPolyfill('The operation was aborted.', 'AbortError') : reason;

  st.aborted = true;
  st.reason = abortReason;

  // Mark dependent signals aborted before firing any abort algorithms or events
  // (WHATWG DOM "signal abort" algorithm).
  const dependentSignalsToAbort = [];
  if (st.dependentSignals.size > 0) {
    for (const dep of st.dependentSignals) {
      const depSt = dep[ABORT_STATE];
      if (depSt.aborted) continue;
      depSt.aborted = true;
      depSt.reason = abortReason;
      if (depSt.sourceSignals) {
        for (const src of depSt.sourceSignals) {
          if (src !== signal) {
            src[ABORT_STATE].dependentSignals.delete(dep);
          }
        }
        depSt.sourceSignals = null;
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

function scheduleTimeout(signal, remainingMs, setTimer = globalThis.setTimeout) {
  const chunk = remainingMs > MAX_TIMEOUT_CHUNK ? MAX_TIMEOUT_CHUNK : remainingMs;
  const nextRemaining = remainingMs - chunk;
  const timer = setTimer(() => {
    if (signal[ABORT_STATE].aborted) return;
    if (nextRemaining > 0) {
      scheduleTimeout(signal, nextRemaining, setTimer);
      return;
    }
    signalAbort(signal, new DOMExceptionPolyfill('The operation timed out.', 'TimeoutError'));
  }, chunk);
  // Prevent multi-week timeouts (e.g. Number.MAX_SAFE_INTEGER) from pinning the event loop.
  if (remainingMs > MAX_TIMEOUT_CHUNK && timer && typeof timer.unref === 'function') {
    timer.unref();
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

function resolveSignalCtor(receiver) {
  return typeof receiver === 'function' &&
    (receiver === BakeAbortSignal || receiver.prototype instanceof BakeAbortSignal)
    ? receiver
    : BakeAbortSignal;
}

export class BakeAbortSignal extends BakeEventTarget {
  constructor(key = undefined) {
    if (key !== SIGNAL_CONSTRUCT_KEY) {
      throw new TypeError('Illegal constructor');
    }
    super();
    Object.defineProperty(this, ABORT_STATE, {
      value: {
        aborted: false,
        reason: undefined,
        algorithms: new Set(),
        dependent: false,
        sourceSignals: null,
        dependentSignals: new Set(),
      },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  throwIfAborted() {
    const st = getAbortState(this);
    if (st.aborted) {
      throw st.reason;
    }
  }

  [ATTACH_ABORT_ALGORITHM](fn) {
    const st = getAbortState(this);
    st.algorithms.add(fn);
    return () => {
      st.algorithms.delete(fn);
    };
  }

  static abort(reason = undefined) {
    const Ctor = resolveSignalCtor(this);
    const signal = new Ctor(SIGNAL_CONSTRUCT_KEY);
    const st = signal[ABORT_STATE];
    st.aborted = true;
    st.reason = reason === undefined ? new DOMExceptionPolyfill('The operation was aborted.', 'AbortError') : reason;
    return signal;
  }

  static timeout(milliseconds) {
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
    const Ctor = resolveSignalCtor(this);
    const signal = new Ctor(SIGNAL_CONSTRUCT_KEY);
    const setTimer = (this && this[TIMEOUT_SCHEDULER]) || globalThis.setTimeout;
    scheduleTimeout(signal, ms === 0 ? 0 : ms, setTimer);
    return signal;
  }

  static any(signals) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'any' on 'AbortSignal': 1 argument required, but only 0 present.");
    }
    if (signals == null || typeof signals[Symbol.iterator] !== 'function') {
      throw new TypeError(
        "Failed to execute 'any' on 'AbortSignal': The provided value cannot be converted to a sequence.",
      );
    }

    // Validate the entire sequence first (WebIDL sequence conversion) before creating or wiring
    // any dependent signal.
    const list = [];
    for (const item of signals) {
      if (!isAbortSignal(item)) {
        throw new TypeError("Failed to execute 'any' on 'AbortSignal': Failed to convert value to 'AbortSignal'.");
      }
      list.push(item);
    }

    const Ctor = resolveSignalCtor(this);
    const result = new Ctor(SIGNAL_CONSTRUCT_KEY);
    const resSt = result[ABORT_STATE];

    for (let i = 0; i < list.length; i++) {
      const sSt = list[i][ABORT_STATE];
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
      const sSt = s[ABORT_STATE];
      if (!sSt.dependent) {
        sourceSignals.add(s);
      } else if (sSt.sourceSignals) {
        for (const src of sSt.sourceSignals) {
          if (!src[ABORT_STATE].aborted) {
            sourceSignals.add(src);
          }
        }
      }
    }
    resSt.sourceSignals = sourceSignals;
    for (const src of sourceSignals) {
      src[ABORT_STATE].dependentSignals.add(result);
    }

    return result;
  }
}

Object.defineProperties(BakeAbortSignal.prototype, {
  aborted: {
    get() {
      return getAbortState(this).aborted;
    },
    enumerable: true,
    configurable: true,
  },
  reason: {
    get() {
      return getAbortState(this).reason;
    },
    enumerable: true,
    configurable: true,
  },
  onabort: {
    get() {
      getAbortState(this);
      return getEventHandler(this, 'abort');
    },
    set(value) {
      getAbortState(this);
      setEventHandler(this, 'abort', value);
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'AbortSignal',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});
setWebIdlName(BakeAbortSignal, 'AbortSignal');
makeEnumerableMethods(BakeAbortSignal.prototype, ['throwIfAborted']);
makeEnumerableMethods(BakeAbortSignal, ['abort', 'timeout', 'any']);

export class BakeAbortController {
  constructor() {
    const SignalCtor =
      (new.target && new.target[SIGNAL_CONSTRUCT_KEY]) ||
      (this.constructor && this.constructor[SIGNAL_CONSTRUCT_KEY]) ||
      BakeAbortSignal;
    Object.defineProperty(this, CONTROLLER_STATE, {
      value: new SignalCtor(SIGNAL_CONSTRUCT_KEY),
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  abort(reason = undefined) {
    const signal = getControllerState(this);
    signalAbort(signal, reason);
  }
}

Object.defineProperties(BakeAbortController.prototype, {
  signal: {
    get() {
      return getControllerState(this);
    },
    enumerable: true,
    configurable: true,
  },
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
 * prerequisites) on `g` when missing (or `force: true`).
 */
export function installWebAbort(g, { force = false } = {}) {
  installDOMException(g, { force });
  installWebEvents(g, { force });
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
  if (g !== globalThis && typeof g.setTimeout === 'function' && g.setTimeout !== globalThis.setTimeout) {
    class ScopedAbortSignal extends BakeAbortSignal {}
    setWebIdlName(ScopedAbortSignal, 'AbortSignal');
    Object.defineProperty(ScopedAbortSignal, TIMEOUT_SCHEDULER, {
      value: (fn, ms) => g.setTimeout(fn, ms),
    });
    class ScopedAbortController extends BakeAbortController {}
    setWebIdlName(ScopedAbortController, 'AbortController');
    Object.defineProperty(ScopedAbortController, SIGNAL_CONSTRUCT_KEY, {
      value: ScopedAbortSignal,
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
