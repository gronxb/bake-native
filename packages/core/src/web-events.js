// Standard WHATWG DOM Events (Event, CustomEvent, EventTarget) for native targets (Hermes has
// none). Zero external dependencies; designed to compose cleanly with web-abort.js (AbortSignal
// extends BakeEventTarget, and EventTarget.addEventListener honors `{ signal }`).
import { DOMExceptionPolyfill } from './dom-exception.js';

const EVENT_STATE = Symbol('bake.event');
const CUSTOM_EVENT_STATE = Symbol('bake.customEvent');
const TARGET_STATE = Symbol('bake.eventTarget');
const TRUSTED_TOKEN = Symbol('bake.event.trusted');

/** Internal hook implemented by BakeAbortSignal so EventTarget can register abort steps. */
export const ATTACH_ABORT_ALGORITHM = Symbol('bake.abortSignal.attach');

const NONE = 0;
const CAPTURING_PHASE = 1;
const AT_TARGET = 2;
const BUBBLING_PHASE = 3;

const EVENT_PHASES = [
  ['NONE', NONE],
  ['CAPTURING_PHASE', CAPTURING_PHASE],
  ['AT_TARGET', AT_TARGET],
  ['BUBBLING_PHASE', BUBBLING_PHASE],
];

function now() {
  if (typeof globalThis.performance !== 'undefined' && typeof globalThis.performance.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function getEventState(self) {
  if (self == null || typeof self !== 'object' || !(EVENT_STATE in self)) {
    throw new TypeError('Illegal invocation');
  }
  return self[EVENT_STATE];
}

function getCustomEventState(self) {
  if (self == null || typeof self !== 'object' || !(CUSTOM_EVENT_STATE in self)) {
    throw new TypeError('Illegal invocation');
  }
  return self[CUSTOM_EVENT_STATE];
}

function getTargetState(self) {
  if (self == null || typeof self !== 'object' || !(TARGET_STATE in self)) {
    throw new TypeError('Illegal invocation');
  }
  return self[TARGET_STATE];
}

function setCanceledFlag(st) {
  if (st.cancelable && !st.inPassiveListener) {
    st.canceled = true;
  }
}

function validateDict(dict, ctorName, dictName) {
  if (dict !== undefined && dict !== null && typeof dict !== 'object' && typeof dict !== 'function') {
    throw new TypeError(`Failed to construct '${ctorName}': The provided value is not of type '${dictName}'.`);
  }
}

function validateCallback(callback, methodName) {
  if (callback !== null && callback !== undefined && typeof callback !== 'function' && typeof callback !== 'object') {
    throw new TypeError(
      `Failed to execute '${methodName}' on 'EventTarget': parameter 2 is not of type 'EventListener'.`,
    );
  }
}

function isAbortSignalLike(signal) {
  if (signal == null || typeof signal !== 'object') return false;
  if (typeof signal[ATTACH_ABORT_ALGORITHM] === 'function') return true;
  if (typeof globalThis.AbortSignal === 'function' && signal instanceof globalThis.AbortSignal) return true;
  return false;
}

function parseAddOptions(options) {
  if (options === undefined || options === null) {
    return { capture: false, once: false, passive: false, signal: undefined };
  }
  if (typeof options === 'object' || typeof options === 'function') {
    const capture = Boolean(options.capture);
    const once = Boolean(options.once);
    const passive = Boolean(options.passive);
    const signal = options.signal;
    if (signal !== undefined && !isAbortSignalLike(signal)) {
      throw new TypeError(
        "Failed to execute 'addEventListener' on 'EventTarget': Failed to read the 'signal' property from 'AddEventListenerOptions': Failed to convert value to 'AbortSignal'.",
      );
    }
    return { capture, once, passive, signal };
  }
  return { capture: Boolean(options), once: false, passive: false, signal: undefined };
}

function parseRemoveCapture(options) {
  if (options !== null && (typeof options === 'object' || typeof options === 'function')) {
    return Boolean(options.capture);
  }
  return Boolean(options);
}

// Single shared getter for the [LegacyUnforgeable] own `isTrusted` property on every Event.
function getIsTrusted() {
  return getEventState(this).isTrusted;
}

function initEventState(st, type, bubbles, cancelable) {
  st.initialized = true;
  st.stopPropagation = false;
  st.stopImmediatePropagation = false;
  st.canceled = false;
  st.isTrusted = false;
  st.target = null;
  st.type = `${type}`;
  st.bubbles = Boolean(bubbles);
  st.cancelable = Boolean(cancelable);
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

export class BakeEvent {
  constructor(type, eventInitDict = undefined, trustedToken = undefined) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to construct 'Event': 1 argument required, but only 0 present.");
    }
    const eventType = `${type}`;
    validateDict(eventInitDict, 'Event', 'EventInit');
    const st = {
      type: eventType,
      bubbles: Boolean(eventInitDict?.bubbles),
      cancelable: Boolean(eventInitDict?.cancelable),
      composed: Boolean(eventInitDict?.composed),
      target: null,
      currentTarget: null,
      eventPhase: NONE,
      canceled: false,
      stopPropagation: false,
      stopImmediatePropagation: false,
      inPassiveListener: false,
      dispatching: false,
      initialized: true,
      isTrusted: trustedToken === TRUSTED_TOKEN,
      timeStamp: now(),
      path: [],
    };
    Object.defineProperty(this, EVENT_STATE, {
      value: st,
      writable: false,
      enumerable: false,
      configurable: false,
    });
    Object.defineProperty(this, 'isTrusted', {
      get: getIsTrusted,
      enumerable: true,
      configurable: false,
    });
  }

  composedPath() {
    return getEventState(this).path.slice();
  }

  stopPropagation() {
    getEventState(this).stopPropagation = true;
  }

  stopImmediatePropagation() {
    const st = getEventState(this);
    st.stopPropagation = true;
    st.stopImmediatePropagation = true;
  }

  preventDefault() {
    setCanceledFlag(getEventState(this));
  }

  initEvent(type, bubbles = false, cancelable = false) {
    const st = getEventState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'initEvent' on 'Event': 1 argument required, but only 0 present.");
    }
    if (st.dispatching) return;
    initEventState(st, type, bubbles, cancelable);
  }
}

Object.defineProperties(BakeEvent.prototype, {
  type: {
    get() {
      return getEventState(this).type;
    },
    enumerable: true,
    configurable: true,
  },
  target: {
    get() {
      return getEventState(this).target;
    },
    enumerable: true,
    configurable: true,
  },
  srcElement: {
    get() {
      return getEventState(this).target;
    },
    enumerable: true,
    configurable: true,
  },
  currentTarget: {
    get() {
      return getEventState(this).currentTarget;
    },
    enumerable: true,
    configurable: true,
  },
  eventPhase: {
    get() {
      return getEventState(this).eventPhase;
    },
    enumerable: true,
    configurable: true,
  },
  bubbles: {
    get() {
      return getEventState(this).bubbles;
    },
    enumerable: true,
    configurable: true,
  },
  cancelable: {
    get() {
      return getEventState(this).cancelable;
    },
    enumerable: true,
    configurable: true,
  },
  composed: {
    get() {
      return getEventState(this).composed;
    },
    enumerable: true,
    configurable: true,
  },
  defaultPrevented: {
    get() {
      return getEventState(this).canceled;
    },
    enumerable: true,
    configurable: true,
  },
  timeStamp: {
    get() {
      return getEventState(this).timeStamp;
    },
    enumerable: true,
    configurable: true,
  },
  cancelBubble: {
    get() {
      return getEventState(this).stopPropagation;
    },
    set(value) {
      const st = getEventState(this);
      if (value) st.stopPropagation = true;
    },
    enumerable: true,
    configurable: true,
  },
  returnValue: {
    get() {
      return !getEventState(this).canceled;
    },
    set(value) {
      const st = getEventState(this);
      if (!value) setCanceledFlag(st);
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'Event',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

for (const [key, value] of EVENT_PHASES) {
  const desc = { value, writable: false, enumerable: true, configurable: false };
  Object.defineProperty(BakeEvent, key, desc);
  Object.defineProperty(BakeEvent.prototype, key, desc);
}
setWebIdlName(BakeEvent, 'Event');
makeEnumerableMethods(BakeEvent.prototype, [
  'composedPath',
  'stopPropagation',
  'stopImmediatePropagation',
  'preventDefault',
  'initEvent',
]);

export class BakeCustomEvent extends BakeEvent {
  constructor(type, eventInitDict = undefined) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to construct 'CustomEvent': 1 argument required, but only 0 present.");
    }
    const eventType = `${type}`;
    validateDict(eventInitDict, 'CustomEvent', 'CustomEventInit');
    super(eventType, eventInitDict);
    const detail =
      eventInitDict !== undefined && eventInitDict !== null && eventInitDict.detail !== undefined
        ? eventInitDict.detail
        : null;
    Object.defineProperty(this, CUSTOM_EVENT_STATE, {
      value: { detail },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  initCustomEvent(type, bubbles = false, cancelable = false, detail = null) {
    const evSt = getEventState(this);
    const customSt = getCustomEventState(this);
    if (arguments.length < 1) {
      throw new TypeError(
        "Failed to execute 'initCustomEvent' on 'CustomEvent': 1 argument required, but only 0 present.",
      );
    }
    if (evSt.dispatching) return;
    initEventState(evSt, type, bubbles, cancelable);
    customSt.detail = detail === undefined ? null : detail;
  }
}

Object.defineProperties(BakeCustomEvent.prototype, {
  detail: {
    get() {
      return getCustomEventState(this).detail;
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'CustomEvent',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});
setWebIdlName(BakeCustomEvent, 'CustomEvent');
makeEnumerableMethods(BakeCustomEvent.prototype, ['initCustomEvent']);

function removeListenerEntry(state, type, entry) {
  if (entry.removed) return;
  entry.removed = true;
  if (entry.cleanupSignal) {
    const cleanup = entry.cleanupSignal;
    entry.cleanupSignal = null;
    cleanup();
  }
  const list = state.listeners.get(type);
  if (!list) return;
  const idx = list.indexOf(entry);
  if (idx >= 0) list.splice(idx, 1);
  if (list.length === 0) state.listeners.delete(type);
}

function addListenerInternal(state, type, callback, { capture, once, passive, signal }) {
  let list = state.listeners.get(type);
  if (!list) {
    list = [];
    state.listeners.set(type, list);
  }
  for (let i = 0; i < list.length; i++) {
    const existing = list[i];
    if (!existing.removed && existing.callback === callback && existing.capture === capture) {
      return;
    }
  }
  const entry = {
    callback,
    capture,
    once,
    passive,
    removed: false,
    cleanupSignal: null,
  };
  list.push(entry);

  if (signal) {
    const onAbort = () => removeListenerEntry(state, type, entry);
    if (typeof signal[ATTACH_ABORT_ALGORITHM] === 'function') {
      entry.cleanupSignal = signal[ATTACH_ABORT_ALGORITHM](onAbort);
    } else if (typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
      entry.cleanupSignal = () => signal.removeEventListener('abort', onAbort);
    }
  }
}

function reportListenerError(err) {
  if (typeof globalThis.console !== 'undefined' && typeof globalThis.console.error === 'function') {
    globalThis.console.error(err);
  }
}

function dispatchEventInternal(target, event) {
  const targetSt = getTargetState(target);
  const evSt = getEventState(event);

  evSt.dispatching = true;
  evSt.target = target;
  evSt.currentTarget = target;
  evSt.eventPhase = AT_TARGET;
  evSt.path = [target];

  try {
    if (!evSt.stopPropagation) {
      const list = targetSt.listeners.get(evSt.type);
      if (list && list.length > 0) {
        const snapshot = list.slice();
        for (let i = 0; i < snapshot.length; i++) {
          if (evSt.stopImmediatePropagation) break;
          const entry = snapshot[i];
          if (entry.removed) continue;
          if (entry.once) {
            removeListenerEntry(targetSt, evSt.type, entry);
          }
          evSt.inPassiveListener = entry.passive;
          try {
            if (typeof entry.callback === 'function') {
              entry.callback.call(target, event);
            } else if (entry.callback !== null && typeof entry.callback === 'object') {
              const handleEvent = entry.callback.handleEvent;
              if (typeof handleEvent !== 'function') {
                throw new TypeError(
                  "Failed to execute 'handleEvent' on 'EventListener': The provided value is not of type 'Function'.",
                );
              }
              handleEvent.call(entry.callback, event);
            }
          } catch (err) {
            reportListenerError(err);
          } finally {
            evSt.inPassiveListener = false;
          }
          if (evSt.stopImmediatePropagation) break;
        }
      }
    }
  } finally {
    evSt.dispatching = false;
    evSt.eventPhase = NONE;
    evSt.currentTarget = null;
    evSt.path = [];
    evSt.stopPropagation = false;
    evSt.stopImmediatePropagation = false;
    evSt.inPassiveListener = false;
  }

  return !evSt.canceled;
}

export class BakeEventTarget {
  constructor() {
    Object.defineProperty(this, TARGET_STATE, {
      value: {
        listeners: new Map(),
        eventHandlers: new Map(),
      },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  addEventListener(type, callback, options = undefined) {
    const state = getTargetState(this);
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to execute 'addEventListener' on 'EventTarget': 2 arguments required, but only ${arguments.length} present.`,
      );
    }
    const eventType = `${type}`;
    validateCallback(callback, 'addEventListener');
    const parsed = parseAddOptions(options);
    if (callback == null) return;
    if (parsed.signal && parsed.signal.aborted) return;
    addListenerInternal(state, eventType, callback, parsed);
  }

  removeEventListener(type, callback, options = undefined) {
    const state = getTargetState(this);
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to execute 'removeEventListener' on 'EventTarget': 2 arguments required, but only ${arguments.length} present.`,
      );
    }
    const eventType = `${type}`;
    validateCallback(callback, 'removeEventListener');
    const capture = parseRemoveCapture(options);
    if (callback == null) return;
    const list = state.listeners.get(eventType);
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!entry.removed && entry.callback === callback && entry.capture === capture) {
        removeListenerEntry(state, eventType, entry);
        return;
      }
    }
  }

  dispatchEvent(event) {
    getTargetState(this);
    if (arguments.length < 1) {
      throw new TypeError(
        "Failed to execute 'dispatchEvent' on 'EventTarget': 1 argument required, but only 0 present.",
      );
    }
    if (event == null || typeof event !== 'object' || !(EVENT_STATE in event)) {
      throw new TypeError("Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.");
    }
    const evSt = event[EVENT_STATE];
    if (evSt.dispatching) {
      throw new DOMExceptionPolyfill(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.",
        'InvalidStateError',
      );
    }
    if (!evSt.initialized) {
      throw new DOMExceptionPolyfill(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event provided is uninitialized.",
        'InvalidStateError',
      );
    }
    evSt.isTrusted = false;
    return dispatchEventInternal(this, event);
  }
}

Object.defineProperty(BakeEventTarget.prototype, Symbol.toStringTag, {
  value: 'EventTarget',
  writable: false,
  enumerable: false,
  configurable: true,
});
setWebIdlName(BakeEventTarget, 'EventTarget');
makeEnumerableMethods(BakeEventTarget.prototype, ['addEventListener', 'removeEventListener', 'dispatchEvent']);

/** Create a trusted BakeEvent (isTrusted === true) for internal platform/API dispatch. */
export function createTrustedEvent(type, eventInitDict) {
  return new BakeEvent(type, eventInitDict, TRUSTED_TOKEN);
}

/** Dispatch a trusted event without clearing `event.isTrusted`. */
export function dispatchTrustedEvent(target, event) {
  getTargetState(target);
  const evSt = getEventState(event);
  if (evSt.dispatching) {
    throw new DOMExceptionPolyfill(
      "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.",
      'InvalidStateError',
    );
  }
  return dispatchEventInternal(target, event);
}

/** Get the current EventHandler IDL attribute value for `type` on `target`. */
export function getEventHandler(target, type) {
  const state = getTargetState(target);
  const record = state.eventHandlers.get(type);
  return record ? record.handler : null;
}

/**
 * Set an EventHandler IDL attribute (`onabort`, `onmessage`, ...) on `target`, preserving
 * HTML-spec registration order relative to `addEventListener` listeners.
 */
export function setEventHandler(target, type, value) {
  const state = getTargetState(target);
  const fn = typeof value === 'function' ? value : null;
  const existing = state.eventHandlers.get(type);
  if (fn === null) {
    if (existing) {
      state.eventHandlers.delete(type);
      const list = state.listeners.get(type);
      if (list) {
        for (let i = 0; i < list.length; i++) {
          if (list[i].callback === existing.wrapper && !list[i].capture) {
            removeListenerEntry(state, type, list[i]);
            break;
          }
        }
      }
    }
    return;
  }
  if (existing) {
    existing.handler = fn;
    return;
  }
  const record = { handler: fn, wrapper: null };
  record.wrapper = function (event) {
    return record.handler.call(this, event);
  };
  state.eventHandlers.set(type, record);
  addListenerInternal(state, type, record.wrapper, {
    capture: false,
    once: false,
    passive: false,
    signal: undefined,
  });
}

/** Install `Event`, `CustomEvent`, and `EventTarget` on `g` when missing (or `force: true`). */
export function installWebEvents(g, { force = false } = {}) {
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
  define('Event', BakeEvent);
  define('CustomEvent', BakeCustomEvent);
  define('EventTarget', BakeEventTarget);
  return {
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
  };
}
