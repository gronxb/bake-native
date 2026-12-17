// Standard WHATWG DOM Events (Event, CustomEvent, EventTarget) for native targets (Hermes has
// none). Zero external dependencies; designed to compose cleanly with web-abort.js (AbortSignal
// extends BakeEventTarget, and EventTarget.addEventListener honors `{ signal }`).
import { DOMExceptionPolyfill } from './dom-exception.js';

const EVENT_STATE = new WeakMap();
const CUSTOM_DETAIL = new WeakMap();
const TARGET_STATE = new WeakMap();
const TRUSTED_TOKEN = Symbol('bake.event.trusted');

/** Internal hook implemented by BakeAbortSignal so EventTarget can register abort steps. */
export const ATTACH_ABORT_ALGORITHM = Symbol('bake.abortSignal.attach');
/** Internal brand check implemented by BakeAbortSignal so EventTarget rejects Object.create(signal). */
export const CHECK_ABORT_SIGNAL_BRAND = Symbol('bake.abortSignal.brand');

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

function resolveDOMException(g) {
  if (g && typeof g.DOMException === 'function') return g.DOMException;
  if (typeof globalThis.DOMException === 'function') return globalThis.DOMException;
  return DOMExceptionPolyfill;
}

function getEventState(self) {
  const st = EVENT_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
}

function getCustomDetail(self) {
  const st = CUSTOM_DETAIL.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
}

function getTargetState(self) {
  const st = TARGET_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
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
  if (typeof signal[CHECK_ABORT_SIGNAL_BRAND] === 'function') {
    return Boolean(signal[CHECK_ABORT_SIGNAL_BRAND]());
  }
  if (typeof signal[ATTACH_ABORT_ALGORITHM] === 'function') return true;
  if (typeof globalThis.AbortSignal === 'function' && signal instanceof globalThis.AbortSignal) {
    try {
      const desc = Object.getOwnPropertyDescriptor(globalThis.AbortSignal.prototype, 'aborted');
      if (desc && typeof desc.get === 'function') {
        desc.get.call(signal);
      }
      return true;
    } catch {
      return false;
    }
  }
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
const getIsTrusted = Object.getOwnPropertyDescriptor(
  {
    get isTrusted() {
      return getEventState(this).isTrusted;
    },
  },
  'isTrusted',
).get;

function initEventState(st, eventType, bubbles, cancelable) {
  st.initialized = true;
  st.stopPropagation = false;
  st.stopImmediatePropagation = false;
  st.canceled = false;
  st.isTrusted = false;
  st.target = null;
  st.type = eventType;
  st.bubbles = bubbles;
  st.cancelable = cancelable;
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

function createEventObject(newTarget, fallbackProto, eventType, bubbles, cancelable, composed, isTrusted) {
  const rawProto = newTarget.prototype;
  const proto =
    rawProto !== null && (typeof rawProto === 'object' || typeof rawProto === 'function') ? rawProto : fallbackProto;
  const instance = Object.create(proto);
  EVENT_STATE.set(instance, {
    type: eventType,
    bubbles,
    cancelable,
    composed,
    target: null,
    currentTarget: null,
    eventPhase: NONE,
    canceled: false,
    stopPropagation: false,
    stopImmediatePropagation: false,
    inPassiveListener: false,
    dispatching: false,
    initialized: true,
    isTrusted,
    timeStamp: now(),
    path: [],
  });
  Object.defineProperty(instance, 'isTrusted', {
    get: getIsTrusted,
    enumerable: true,
    configurable: false,
  });
  return instance;
}

const EventProto = Object.create(Object.prototype);

function EventCtor(type) {
  void type;
}

Object.defineProperties(EventCtor, {
  name: {
    value: 'Event',
    writable: false,
    enumerable: false,
    configurable: true,
  },
  length: {
    value: 1,
    writable: false,
    enumerable: false,
    configurable: true,
  },
  prototype: {
    value: EventProto,
    writable: false,
    enumerable: false,
    configurable: false,
  },
});

export const BakeEvent = new Proxy(EventCtor, {
  apply() {
    throw new TypeError(
      "Failed to construct 'Event': Please use the 'new' operator, this DOM object constructor cannot be called as a function.",
    );
  },
  construct(_target, args, newTarget) {
    if (args.length < 1) {
      throw new TypeError("Failed to construct 'Event': 1 argument required, but only 0 present.");
    }
    // Convert arguments and read EventInit dictionary BEFORE reading new.target.prototype.
    const eventType = `${args[0]}`;
    const eventInitDict = args[1];
    validateDict(eventInitDict, 'Event', 'EventInit');
    const bubbles = eventInitDict != null ? Boolean(eventInitDict.bubbles) : false;
    const cancelable = eventInitDict != null ? Boolean(eventInitDict.cancelable) : false;
    const composed = eventInitDict != null ? Boolean(eventInitDict.composed) : false;
    return createEventObject(
      newTarget,
      EventProto,
      eventType,
      bubbles,
      cancelable,
      composed,
      args[2] === TRUSTED_TOKEN,
    );
  },
});

const EventProtoMembers = {
  composedPath() {
    return getEventState(this).path.slice();
  },
  stopPropagation() {
    getEventState(this).stopPropagation = true;
  },
  stopImmediatePropagation() {
    const st = getEventState(this);
    st.stopPropagation = true;
    st.stopImmediatePropagation = true;
  },
  preventDefault() {
    setCanceledFlag(getEventState(this));
  },
  initEvent(type, bubbles = false, cancelable = false) {
    const st = getEventState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'initEvent' on 'Event': 1 argument required, but only 0 present.");
    }
    // Convert arguments per WebIDL before the dispatching early-return check.
    const eventType = `${type}`;
    const b = Boolean(bubbles);
    const c = Boolean(cancelable);
    if (st.dispatching) return;
    initEventState(st, eventType, b, c);
  },
  get type() {
    return getEventState(this).type;
  },
  get target() {
    return getEventState(this).target;
  },
  get srcElement() {
    return getEventState(this).target;
  },
  get currentTarget() {
    return getEventState(this).currentTarget;
  },
  get eventPhase() {
    return getEventState(this).eventPhase;
  },
  get bubbles() {
    return getEventState(this).bubbles;
  },
  get cancelable() {
    return getEventState(this).cancelable;
  },
  get composed() {
    return getEventState(this).composed;
  },
  get defaultPrevented() {
    return getEventState(this).canceled;
  },
  get timeStamp() {
    return getEventState(this).timeStamp;
  },
  get cancelBubble() {
    return getEventState(this).stopPropagation;
  },
  set cancelBubble(value) {
    const st = getEventState(this);
    if (value) st.stopPropagation = true;
  },
  get returnValue() {
    return !getEventState(this).canceled;
  },
  set returnValue(value) {
    const st = getEventState(this);
    if (!value) setCanceledFlag(st);
  },
};

Object.defineProperties(EventProto, {
  constructor: {
    value: BakeEvent,
    writable: true,
    enumerable: false,
    configurable: true,
  },
  ...Object.getOwnPropertyDescriptors(EventProtoMembers),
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
  Object.defineProperty(EventProto, key, desc);
}

const CustomEventProto = Object.create(EventProto);

function CustomEventCtor(type) {
  void type;
}

Object.setPrototypeOf(CustomEventCtor, BakeEvent);
Object.defineProperties(CustomEventCtor, {
  name: {
    value: 'CustomEvent',
    writable: false,
    enumerable: false,
    configurable: true,
  },
  length: {
    value: 1,
    writable: false,
    enumerable: false,
    configurable: true,
  },
  prototype: {
    value: CustomEventProto,
    writable: false,
    enumerable: false,
    configurable: false,
  },
});

export const BakeCustomEvent = new Proxy(CustomEventCtor, {
  apply() {
    throw new TypeError(
      "Failed to construct 'CustomEvent': Please use the 'new' operator, this DOM object constructor cannot be called as a function.",
    );
  },
  construct(_target, args, newTarget) {
    if (args.length < 1) {
      throw new TypeError("Failed to construct 'CustomEvent': 1 argument required, but only 0 present.");
    }
    // Convert arguments and read CustomEventInit (EventInit + detail) BEFORE reading new.target.prototype.
    const eventType = `${args[0]}`;
    const eventInitDict = args[1];
    validateDict(eventInitDict, 'CustomEvent', 'CustomEventInit');
    const bubbles = eventInitDict != null ? Boolean(eventInitDict.bubbles) : false;
    const cancelable = eventInitDict != null ? Boolean(eventInitDict.cancelable) : false;
    const composed = eventInitDict != null ? Boolean(eventInitDict.composed) : false;
    const rawDetail = eventInitDict != null ? eventInitDict.detail : undefined;
    const detail = rawDetail !== undefined ? rawDetail : null;
    const instance = createEventObject(newTarget, CustomEventProto, eventType, bubbles, cancelable, composed, false);
    CUSTOM_DETAIL.set(instance, { detail });
    return instance;
  },
});

const CustomEventProtoMembers = {
  initCustomEvent(type, bubbles = false, cancelable = false, detail = null) {
    const evSt = getEventState(this);
    const customSt = getCustomDetail(this);
    if (arguments.length < 1) {
      throw new TypeError(
        "Failed to execute 'initCustomEvent' on 'CustomEvent': 1 argument required, but only 0 present.",
      );
    }
    // Convert arguments per WebIDL before the dispatching early-return check.
    const eventType = `${type}`;
    const b = Boolean(bubbles);
    const c = Boolean(cancelable);
    if (evSt.dispatching) return;
    initEventState(evSt, eventType, b, c);
    customSt.detail = detail === undefined ? null : detail;
  },
  get detail() {
    return getCustomDetail(this).detail;
  },
};

Object.defineProperties(CustomEventProto, {
  constructor: {
    value: BakeCustomEvent,
    writable: true,
    enumerable: false,
    configurable: true,
  },
  ...Object.getOwnPropertyDescriptors(CustomEventProtoMembers),
  [Symbol.toStringTag]: {
    value: 'CustomEvent',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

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
  const remaining = list.length;
  if (remaining === 0) state.listeners.delete(type);
  if (state.onListenerChange) state.onListenerChange(type, remaining);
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

  if (state.onListenerChange) state.onListenerChange(type, list.length);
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
    TARGET_STATE.set(this, {
      listeners: new Map(),
      eventHandlers: new Map(),
      globalObj: globalThis,
      onListenerChange: null,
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
    const targetSt = getTargetState(this);
    if (arguments.length < 1) {
      throw new TypeError(
        "Failed to execute 'dispatchEvent' on 'EventTarget': 1 argument required, but only 0 present.",
      );
    }
    const evSt = EVENT_STATE.get(event);
    if (!evSt) {
      throw new TypeError("Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.");
    }
    if (evSt.dispatching) {
      const DOMEx = resolveDOMException(targetSt.globalObj);
      throw new DOMEx(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.",
        'InvalidStateError',
      );
    }
    if (!evSt.initialized) {
      const DOMEx = resolveDOMException(targetSt.globalObj);
      throw new DOMEx(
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

/** Internal hook used by web-abort.js to observe listener additions/removals on an EventTarget. */
export function setTargetListenerObserver(target, observer) {
  getTargetState(target).onListenerChange = observer;
}

/** Internal hook used by web-abort.js to bind an EventTarget to its realm global object. */
export function setTargetGlobal(target, globalObj) {
  getTargetState(target).globalObj = globalObj || globalThis;
}

/** Create a trusted BakeEvent (isTrusted === true) for internal platform/API dispatch. */
export function createTrustedEvent(type, eventInitDict) {
  return new BakeEvent(type, eventInitDict, TRUSTED_TOKEN);
}

/** Dispatch a trusted event without clearing `event.isTrusted`. */
export function dispatchTrustedEvent(target, event) {
  const targetSt = getTargetState(target);
  const evSt = getEventState(event);
  if (evSt.dispatching) {
    const DOMEx = resolveDOMException(targetSt.globalObj);
    throw new DOMEx(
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
 * HTML-spec registration order relative to `addEventListener` listeners and honoring
 * `[LegacyTreatNonObjectAsNull]` (non-null objects are stored and returned on read, but
 * non-callable objects are treated as no-ops when fired).
 */
export function setEventHandler(target, type, value) {
  const state = getTargetState(target);
  const handler = value !== null && (typeof value === 'object' || typeof value === 'function') ? value : null;
  const existing = state.eventHandlers.get(type);
  if (handler === null) {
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
    existing.handler = handler;
    return;
  }
  const record = { handler, wrapper: null };
  record.wrapper = function (event) {
    if (typeof record.handler === 'function') {
      return record.handler.call(this, event);
    }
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
  const TargetCtor =
    g === globalThis
      ? BakeEventTarget
      : new Proxy(BakeEventTarget, {
          construct(_target, args, newTarget) {
            const instance = Reflect.construct(BakeEventTarget, args, newTarget);
            setTargetGlobal(instance, g);
            return instance;
          },
        });
  define('Event', BakeEvent);
  define('CustomEvent', BakeCustomEvent);
  define('EventTarget', TargetCtor);
  return {
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
  };
}
