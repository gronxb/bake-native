// Runs inside Hermes. Bridges a renderer root to the native host:
//   JS -> native: __host.post('batch' | 'timer' | 'error', json)   (drained by Swift after each call)
//   native -> JS: __bakeDispatch(listenerId, payload), __bakeDispatchEvent(event) (one DOM
//                 event along its capture / bubble path), __bakeTimer(id), __bakeHostEvent(name, payload),
//                 __bakeNet(id, event) (fetch answers, web-fetch.js)
//   installed by the host before this runs: globalThis.__bn (JSI bridge + module allowlist/constants),
//   __bakeInitialProps (root component props), __bakeEmit(name, payload) (JS -> host events),
//   __bakeReportError({kind, message, stack, code}) (debug cores only: the red error overlay)
import { createSignalViewRefs } from './signal/view-ref.js';
import { createSignalSession } from './signal/signal-driver.js';
import { installDOMException } from './dom-exception.js';
import { installWebEvents } from './web-events.js';
import { installWebAbort } from './web-abort.js';
import { installWebUrl } from './web-url.js';
import { installWebConsole } from './web-console.js';
import { installWebPerformance } from './web-performance.js';
import { installStructuredClone } from './structured-clone.js';
import { installIdleCallback } from './idle-callback.js';
import { installHostTimers } from './host-timers.js';
import { blobBytes, installWebFetch } from './web-fetch.js';
import { installWebSocket } from './web-socket.js';
import { installSignalFetch } from './signal-fetch.js';
import { installWebCrypto } from './web-crypto.js';
import { installDialogs } from './dialogs.js';
import { installVisibility } from './visibility.js';
import { installElementApi } from './element-api.js';
import { installCanvas } from './signal/canvas.js';
import { installMediaElement } from './media-element.js';
import { trackUnhandledRejections } from './uncaught-errors.js';
import { createFallbackViewRefs } from './view-ref.js';
import { bakeProps, createCaughtErrorReporter, installBakeTraps, takePropReads, throwIfRead } from './first-screen.js';
import { syncDimensions } from './platform.js';
import { installIntlNumberFormatPolyfill } from './intl-number-format.js';

if (!globalThis.__bakeBaking) installIntlNumberFormatPolyfill(globalThis);

// Signal Engine host (`globalThis.__bn`): all mutations, styles, and events go directly
// through `__bn.*` NativeState handles. The JSON `post` fallback serves build-time baking
// and Node VM tests that mount a bundle without a native Signal Engine host.
const signalSession = globalThis.__bn ? createSignalSession(globalThis.__bn) : null;
// Focus, field order and scroll plans for the keyboard APIs in platform.js.
if (signalSession) {
  const { bindKeyboard } = globalThis.__bn;
  const focusWatchers = new Set();
  const handle = (id) => (id == null ? null : element(id));
  // A button can blur the field before its handler asks for the next one.
  let lastTextFieldId = null;
  signalSession.setFocusChangeListener((id) => {
    if (id != null && signalSession.isTextField(id)) lastTextFieldId = id;
    for (const fn of [...focusWatchers]) fn(handle(id));
  });
  globalThis.__bakeTextFields = {
    planScroll: bindKeyboard && ((el, from, to) => bindKeyboard(signalSession.getHandle(el.id), 7, from, to)),
    order: () => signalSession.textFieldIds().map(handle),
    active: () => handle(signalSession.activeElementId),
    last: () => handle(lastTextFieldId),
    isTextField: (el) => el != null && signalSession.isTextField(el.id),
    focus: (el) => {
      if (el.id != null && !current?.closing) signalSession.focus(el.id);
    },
    watch(fn) {
      focusWatchers.add(fn);
      return () => focusWatchers.delete(fn);
    },
  };
}
const post = globalThis.__bakePost ?? (typeof __host !== 'undefined' ? __host.post : () => {});
// Real time for optional per-batch phase-timing samples (`BAKE_PHASE_TIMINGS=1`).
const wallNow = globalThis.__bakeWallNow;

// Scoped <style> blocks: the compiler emits registerUniversalStyles(moduleId, [{id, css}])
// at module evaluation, so sheets reach the host before the first commit.
// Each sheet has a key (the module's id; `<id>#<n>` from its second sheet on): a host that keeps
// stylesheets by key replaces the one a module registered before when the module is evaluated
// again (bake dev's hot updates), and drops it when the module registers none.
const styleCounts = new Map();
export function sendStyles(moduleId, sheets) {
  if (signalSession) {
    const list = Array.isArray(sheets) ? sheets : [];
    const key = (i) => (i === 0 ? moduleId : moduleId + '#' + i);
    for (let i = 0; i < list.length; i++) {
      const css = list[i]?.css;
      if (css) signalSession.addStylesheet(css, key(i));
    }
    // Sheets an earlier evaluation of the module registered and this one does not.
    const before = styleCounts.get(moduleId) ?? 0;
    for (let i = list.length; i < before; i++) signalSession.addStylesheet('', key(i));
    styleCounts.set(moduleId, list.length);
    return;
  }
  post('styles', JSON.stringify({ moduleId, sheets }));
}

// --- errors: a debug core installs __bakeReportError and shows what reaches it on the
// host's red error overlay (`bake inspect errors`). Render / commit errors no boundary claims go
// there through the root's onUncaughtError, unhandled promise rejections through Hermes'
// rejection tracker. Errors that escape a host entry (timers, events) the core sees itself.
// A release core installs no handler; it logs unhandled rejections with their raw stack.
const reportError = globalThis.__bakeReportError;
const report =
  reportError &&
  ((kind, e) =>
    reportError({ kind, message: String(e?.message ?? e), stack: String(e?.stack ?? ''), code: e?.code ?? null }));
trackUnhandledRejections(globalThis, report);

// --- timers & queueMicrotask ---
installHostTimers(globalThis, { postFn: post, useNative: Boolean(signalSession) });

// Standard Web/JS runtime globals always available in both minimal and full builds.
// Always pass `{ force: true }` so live Hermes replaces bare C++ bootstrap stubs from
// `bake_jsi.cpp` with our spec-compliant JS implementations in strict dependency order:
// 1. DOMException -> 2. Event/EventTarget -> 3. AbortController/AbortSignal ->
// 4. URL/URLSearchParams -> 5. Web Fetch (Headers/Request/Response/Blob/File/FormData/FileReader) ->
// 6. structuredClone -> 7. Performance (preserving native monotonic clock) -> Console & IdleCallback.
installDOMException(globalThis, { force: true });
installWebEvents(globalThis, { force: true });
installWebAbort(globalThis, { force: true });
installWebUrl(globalThis, { force: true });
if (__BAKE_WEB_FETCH__) {
  installWebFetch(globalThis, null);
  if (signalSession) installSignalFetch(globalThis);
  if (__BAKE_WEB_SOCKET__ && signalSession && !globalThis.WebSocket) installWebSocket(globalThis, blobBytes);
}
installStructuredClone(globalThis, { force: true });
if (!globalThis.__bakeBaking) {
  installWebPerformance(globalThis, { force: true });
}
installWebConsole(globalThis);
installIdleCallback(globalThis);
// crypto.getRandomValues / randomUUID (bake_jsi installs native crypto on Signal Engine hosts).
if (__BAKE_WEB_CRYPTO__ && (!signalSession || typeof globalThis.crypto?.getRandomValues !== 'function'))
  installWebCrypto(globalThis);
// alert() / confirm() as the platform's system dialog, returning a Promise (dialogs.js, the
// built-in native.BakeDialogs). Bundled only when the app names one (bake build, __BAKE_DIALOGS__).
if (__BAKE_DIALOGS__) installDialogs(globalThis);

// --- host events (root.send(name, payload) in Swift/Kotlin); `host.on` subscribes ---
const hostListeners = (globalThis.__bakeHostListeners ??= new Map());
globalThis.__bakeHostEvent = (name, payload) => {
  const set = hostListeners.get(name);
  if (set) for (const fn of [...set]) fn(payload);
  return true;
};
if (signalSession) {
  const prevBnHostEvent = globalThis.__bnHostEvent;
  globalThis.__bnHostEvent = (name, payload) => {
    if (name === 'resize' || name === 'orientationchange') {
      syncDimensions();
      if (current?.live) signalSession.flushLayoutListeners(current.root);
    }
    if (typeof prevBnHostEvent === 'function') prevBnHostEvent(name, payload);
    return true;
  };
}
// document.visibilityState / hidden / visibilitychange from the host's __bakeVisibility events
// (visibility.js). Bundled only when the app names one (bake build, __BAKE_VISIBILITY__).
if (__BAKE_VISIBILITY__) installVisibility(globalThis, hostListeners, signalSession);

// --- phase timings (BAKE_PHASE_TIMINGS=1 builds only): per batch, the time
// from the JS entry (dispatch, timer, host event) or the previous batch to this batch's apply,
// i.e. event handler + Octane render + diff, logged as "\u0001bake:phase render <ms>" after the
// batch is sent. `phaseAt` is that entry's start on the wall clock.
let phaseAt = 0;
function timeEntries() {
  for (const name of ['__bakeDispatch', '__bakeDispatchEvent', '__bakeTimer', '__bakeHostEvent']) {
    const f = globalThis[name];
    if (typeof f === 'function')
      globalThis[name] = function (...args) {
        phaseAt = wallNow();
        return f.apply(this, args);
      };
  }
}

// Only views animated through their refs bind a native setter, on the first translation.
if (__BAKE_VIEW_REF__) {
  globalThis.__bakeViewRefs = signalSession ? createSignalViewRefs(signalSession) : createFallbackViewRefs();
}
let current;
const hostEvent = globalThis.__bakeHostEvent;
const hostTimer = globalThis.__bakeTimer;
// The host drops the document immediately after Hermes. Block writes during
// cleanup, including cached ref writes, but leave the final layout readable.
globalThis.__bakeUnmount = () => {
  if (!current?.live) return;
  globalThis.__bakeClosing = true;
  current.closing = true;
  current.handle.unmount();
};

// --- driver: every accepted commit becomes one batch for the native host ---
const EVENT_ALIASES = { press: 'click', doubleclick: 'dblclick' };
function createDriver(mount) {
  return {
    id: 'native',
    signal: signalSession,
    // Installed only by an opted-in UI-thread host. The baker and Octane keep their usual path.
    finishReactCommit: globalThis.__bakeFinishReactCommit,
    trackStyleBinding:
      typeof globalThis.__bn?.tryStyleTranslate === 'function' ? signalSession.trackStyleBinding : undefined,
    updates: {
      // `changed` (optional host-provided hint): `next` is `previous` with only `next[changed.name]`
      // replaced, a style object differing from the previous one only in `changed.keys`.
      // `onlyTransform` (React, which compares the props once in commitUpdate): whether `next` is
      // `previous` with only `style.transform` replaced, between style objects with the same keys.
      classify(_type, previous, next, changed) {
        if (signalSession) {
          if (changed?.name === 'style' && changed.keys.length === 1 && changed.keys[0] === 'transform') {
            signalSession.classifyTranslation(previous, next);
          }
        }
        return 'update';
      },
    },
    events: {
      classify(name) {
        if (!/^on[A-Z]/.test(name)) return null;
        const type = name.slice(2).toLowerCase();
        return { type: EVENT_ALIASES[type] ?? type, priority: 'discrete' };
      },
    },
    // Encoded when applied, not when prepared: Octane may hold a prepared batch (suspended) and
    // abort it after later batches were sent, and the stream's definitions must follow the order
    // batches reach the core.
    prepareBatch(_container, batch) {
      return {
        apply() {
          if (mount.closing || current !== mount) return;
          // A replacement root can reuse renderer ids. Invalidate old refs before that happens.
          if (elements.size !== 0) {
            for (const c of batch.commands) {
              if (c.op === 'destroy') {
                const el = elements.get(c.id);
                if (!el) continue;
                if (__BAKE_VIEW_REF__) globalThis.__bakeViewRefs.detach?.(el);
                el.id = null;
                elements.delete(c.id);
                if (__BAKE_ELEMENT_API__) elementApi.destroyRefListeners(c.id);
              }
            }
          }
          mediaApi?.track(batch.commands);
          if (signalSession) {
            signalSession.applyBatch(batch, mount.root, element);
            return;
          }
          const t0 = wallNow ? wallNow() : 0;
          post('batch', JSON.stringify(batch));
          if (__BAKE_PHASE_TIMINGS__ && wallNow && phaseAt !== 0) {
            console.log('\u0001bake:phase render ' + (t0 - phaseAt));
            phaseAt = wallNow();
          }
        },
        abort() {},
      };
    },
    // Refs get the same element handle as event targets (`event.target === ref.current`).
    getPublicInstance(_container, id) {
      return element(id);
    },
    // A node with a handle (a ref, an event's target) may have listeners, pointer capture, media
    // state or direct writes behind it, which go only when the node is destroyed: a renderer that
    // reuses native views for other elements leaves such a node alone.
    hasPublicInstance(id) {
      return elements.has(id);
    },
  };
}

// --- element handles: on Signal Engine, back __bakeElement directly via __bn.rect/focus/blur ---
if (signalSession) {
  if (!globalThis.__bakeElementChildren) {
    globalThis.__bakeElementChildren = (el) => {
      const rec = el && typeof el.id === 'number' ? signalSession.nodes.get(el.id) : null;
      if (!rec) return [];
      const out = [];
      for (let i = 0; i < rec.children.length; i++) {
        const c = rec.children[i];
        if (c && c.type !== '#text' && !c.destroyed) out.push(element(c.id));
      }
      return out;
    };
  }
  if (!globalThis.__bakeFirstTabbable) {
    const TABBABLE_TAGS = new Set(['input', 'textarea', 'select', 'button', 'bake-textinput']);
    const isTabbableRec = (c) => {
      const props = c.props || {};
      if (props.disabled || props.hidden || props['aria-hidden'] === true || props['aria-hidden'] === 'true') {
        return false;
      }
      const ti = props.tabIndex ?? props.tabindex;
      if (ti != null && Number(ti) < 0) return false;
      if (c.type === 'input' && props.type === 'hidden') return false;
      if (TABBABLE_TAGS.has(c.type)) return true;
      if (c.type === 'a' && props.href != null) return true;
      return ti != null && Number(ti) >= 0;
    };
    const findFirstTabbable = (rec) => {
      for (let i = 0; i < rec.children.length; i++) {
        const c = rec.children[i];
        if (!c || c.type === '#text' || c.destroyed) continue;
        if (isTabbableRec(c)) return element(c.id);
        const nested = findFirstTabbable(c);
        if (nested) return nested;
      }
      return null;
    };
    globalThis.__bakeFirstTabbable = (el) => {
      const rec = el && typeof el.id === 'number' ? signalSession.nodes.get(el.id) : null;
      return rec ? findFirstTabbable(rec) : null;
    };
  }
  if (!globalThis.__bakeTranslate) {
    globalThis.__bakeTranslate = (el, tx, ty) => {
      if (current?.closing || !el || typeof el.id !== 'number') return false;
      return signalSession.setTransformDirect(el.id, { _pure: 1, _tx: tx, _ty: ty });
    };
  }
}
if (signalSession && !globalThis.__bakeElement) {
  globalThis.__bakeElement = (op, id, a, b) => {
    if (op === 0) return signalSession.readElementGeometry(id);
    if (op === 1) {
      if (id != null && !current?.closing) signalSession.focus(id);
      return;
    }
    if (op === 2) {
      if (id != null && !current?.closing) signalSession.blur(id);
      return;
    }
    if (op === 3) return signalSession.activeElementId;
    if (op === 4) {
      let cur = signalSession.nodes.get(a);
      while (cur) {
        if (cur.id === id) return true;
        cur = cur.parent;
      }
      return false;
    }
    if (op === 5) return signalSession.getComputedStyle(id, a);
    if (op === 6 && !current?.closing) {
      if (b) signalSession.registerRefListener(id, a, null);
      else signalSession.unregisterRefListener(id, a, null);
      return;
    }
    return null;
  };
}
const elementApi = __BAKE_ELEMENT_API__ ? installElementApi(globalThis, (id) => element(id)) : null;
const refListeners = elementApi ? elementApi.refListeners : new Map();
const runRefListeners = elementApi ? elementApi.runRefListeners : () => {};
if (signalSession && elementApi) {
  signalSession.setRefListenerRunner(runRefListeners);
}
const canvasApi = __BAKE_CANVAS__ && signalSession ? installCanvas(globalThis, signalSession) : null;
// --- <video> handles: the media element's members (media-element.js) only in bundles that
// render <video>, on top of the element APIs' prototype when the bundle has those too.
const mediaApi = __BAKE_MEDIA__
  ? installMediaElement(
      elementApi ? elementApi.proto : null,
      (id, proto) => {
        const el = elements.get(id);
        if (el && Object.getPrototypeOf(el) !== proto) Object.setPrototypeOf(el, proto);
      },
      signalSession ? (id) => signalSession.keyForId(id) : undefined,
    )
  : null;
if (signalSession && mediaApi) {
  signalSession.setMediaApi(mediaApi);
}

// --- DOM events with propagation ---
// The core sends one event with its listeners in dispatch order: [listener, nodeId, phase]
// (1 capture, 2 at target, 3 bubble). One event object goes to all of them, as in the DOM:
// stopPropagation() ends the path after the current element, stopImmediatePropagation() at
// once, preventDefault() cancels the core's default action (Tab navigation). Elements are
// handles: {id, setPointerCapture, releasePointerCapture, hasPointerCapture}. The outcome goes
// back as an `eventDone` post before this returns.
const elements = new Map();
const captured = new Map(); // pointerId -> node id (what JS asked for; the core decides)
let pendingCaptures = null;
const elementProtoMethods = {
  nodeType: 1,
  setPointerCapture(pointerId) {
    captured.set(pointerId, this.id);
    if (signalSession) signalSession.capturedPointers.set(pointerId, this.id);
    (pendingCaptures ??= []).push([this.id, pointerId, 1]);
  },
  releasePointerCapture(pointerId) {
    if (captured.get(pointerId) === this.id) captured.delete(pointerId);
    if (signalSession && signalSession.capturedPointers.get(pointerId) === this.id)
      signalSession.capturedPointers.delete(pointerId);
    (pendingCaptures ??= []).push([this.id, pointerId, 0]);
  },
  hasPointerCapture(pointerId) {
    return captured.get(pointerId) === this.id;
  },
  scrollTo(xOrOpts, y) {
    if (!signalSession || current?.closing) return;
    if (xOrOpts && typeof xOrOpts === 'object') {
      signalSession.scrollTo(this.id, xOrOpts.left ?? 0, xOrOpts.top ?? 0, xOrOpts.behavior === 'smooth');
    } else {
      signalSession.scrollTo(this.id, Number(xOrOpts) || 0, Number(y) || 0, false);
    }
  },
  scrollIntoView(arg) {
    if (!signalSession || current?.closing) return;
    signalSession.scrollIntoView(this.id, arg);
  },
  get value() {
    if (Object.prototype.hasOwnProperty.call(this, '__bakeExpandoValue')) return this.__bakeExpandoValue;
    if (signalSession) return signalSession.getControlValue(this.id);
    return undefined;
  },
  set value(v) {
    if (current?.closing) return;
    if (signalSession && signalSession.setControlValue(this.id, v)) {
      return;
    }
    this.__bakeExpandoValue = v;
  },
};
const elementProtos = new WeakMap();
const elementProtoDescriptors = Object.getOwnPropertyDescriptors(elementProtoMethods);
const baseElementProto = Object.defineProperties(Object.create(null), elementProtoDescriptors);
function elementProtoFor(base) {
  if (!base) return baseElementProto;
  let proto = elementProtos.get(base);
  if (!proto) {
    proto = Object.defineProperties(Object.create(base), elementProtoDescriptors);
    elementProtos.set(base, proto);
  }
  return proto;
}
function element(id) {
  if (id == null) return null;
  let el = elements.get(id);
  if (!el) {
    const baseProto = mediaApi?.isVideo(id) ? mediaApi.proto : elementApi?.proto;
    el = Object.create(elementProtoFor(baseProto));
    el.id = id;
    if (canvasApi) canvasApi(el);
    elements.set(id, el);
  }
  return el;
}
function dispatchDomEvent(root, message, isInactiveListenerError) {
  const { token, type, target, related, payload, deliveries } = message;
  if (type === 'lostpointercapture' || type === 'pointerup' || type === 'pointercancel') {
    if (captured.get(payload.pointerId) === target || type !== 'lostpointercapture') captured.delete(payload.pointerId);
  } else if (type === 'gotpointercapture') {
    captured.set(payload.pointerId, target);
  }
  let stopped = false;
  let immediate = false;
  let prevented = false;
  const eventTarget = element(target);
  if (eventTarget && typeof payload.target?.value === 'string') eventTarget.value = payload.target.value;
  const event = Object.assign({}, payload, {
    type,
    target: eventTarget,
    currentTarget: null,
    relatedTarget: element(related),
    eventPhase: 0,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      if (payload.cancelable) prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      stopped = true;
      immediate = true;
      event.__immediate = true;
    },
    persist() {},
    nativeEvent: null,
  });
  event.nativeEvent = event;
  pendingCaptures = null;
  let error = null;
  function dispatch() {
    let current = null;
    let refsAtTarget = false;
    for (let i = 0; i < deliveries.length; i++) {
      const delivery = deliveries[i];
      const listener = delivery[0];
      const node = delivery[1];
      const phase = delivery[2];
      if (immediate || (stopped && node !== current)) break;
      current = node;
      event.currentTarget = element(node);
      event.eventPhase = phase;
      try {
        // 0: only addEventListener listeners of this element.
        if (listener !== 0) root.dispatchEvent(listener, event);
        if (__BAKE_ELEMENT_API__ && refListeners.has(node)) {
          if (phase === 1) runRefListeners(node, type + 'capture', event);
          else if (phase === 3) runRefListeners(node, type, event);
          else if (!refsAtTarget) {
            // At the target both phases run, capture first, once per event.
            refsAtTarget = true;
            runRefListeners(node, type + 'capture', event);
            if (!immediate) runRefListeners(node, type, event);
          }
        }
      } catch (e) {
        // A listener an earlier one unmounted no longer runs (the DOM's removed listener).
        if (!isInactiveListenerError?.(e)) error ??= e;
      }
    }
  }
  try {
    if (root.eventScope) root.eventScope('discrete', dispatch);
    else dispatch();
  } finally {
    event.currentTarget = null;
    event.eventPhase = 0;
    post('eventDone', JSON.stringify({ token, prevented, captures: pendingCaptures ?? [] }));
    pendingCaptures = null;
  }
  if (error) throw error;
  return true;
}

/** The adapter supplies render, prepare, dispatchEvent and dispose. Only the returned handle retires the root. */
export function mountNative(App, adapter) {
  // An accepted dev update keeps the existing component state. A full reload
  // retires the document via __bakeUnmount before evaluating the new bundle.
  if (typeof __BAKE_DEV__ !== 'undefined' && __BAKE_DEV__ && current?.live) {
    current.root.rerender(App);
    return current.handle;
  }
  if (current) throw new Error('A native root is already mounted. Call unmount() before mounting again.');
  const mount = { live: true, closing: false, handle: { unmount } };
  const driver = createDriver(mount);
  const root = adapter.createRoot(driver, {
    scheduleMicrotask: signalSession?.scheduleAfterCommit ?? queueMicrotask,
    onUncaughtError: report && ((e) => report('render', e)),
    onCaughtError: createCaughtErrorReporter(globalThis, post),
  });
  mount.root = root;
  current = mount;
  function unmount() {
    if (!mount.live) return;
    mount.live = false;
    try {
      if (mount.closing) {
        driver.finishReactCommit = undefined;
        if (signalSession) signalSession.closing = true;
      }
      root.dispose();
    } finally {
      // Leave the node store readable until the last cleanup has measured its refs.
      if (mount.closing) signalSession?.dispose();
      signalSession?.setHostContext(null, element);
      current = null;
      globalThis.__bakeRoot = null;
      globalThis.__bakeHostEvent = hostEvent;
      globalThis.__bakeTimer = hostTimer;
      globalThis.__bnDispatch = () => 0;
      globalThis.__bakeDispatch = globalThis.__bakeDispatchEvent = () => false;
    }
  }
  if (signalSession) {
    if (typeof signalSession.setHostContext === 'function') {
      signalSession.setHostContext(root, element);
    }
    // Register bundled app.css stylesheet when not already embedded by frame.baked
    if (
      typeof globalThis.__bakeAppCss === 'string' &&
      globalThis.__bakeAppCss.length > 0 &&
      signalSession.adoptedCount === 0
    ) {
      // Keyed: bake dev replaces this sheet when only the app's CSS changed.
      signalSession.addStylesheet(globalThis.__bakeAppCss, 'app.css');
    }
  }
  globalThis.__bakeRoot = { ...mount.handle, lifetime: root.lifetime };
  if (signalSession)
    globalThis.__bnDispatch = (key, type, payload, extra) =>
      mount.live ? signalSession.dispatchFromNative(root, element, null, key, type, payload, extra, mediaApi) : 0;
  for (const [name, dispatch] of [
    ['__bakeHostEvent', hostEvent],
    ['__bakeTimer', hostTimer],
  ]) {
    if (dispatch)
      globalThis[name] = (...args) =>
        mount.live && (root.runInput ? root.runInput(() => dispatch(...args)) : dispatch(...args));
  }
  // A target-only event (input, change, scroll, submit, media, ...) goes to the one listener of
  // the element it happened on, so that element is the currentTarget while the listener runs, as
  // in the DOM, and null once dispatch is over. The core sends the element's fields as `target`.
  globalThis.__bakeDispatch = (listener, payload) => {
    if (!mount.live) return false;
    payload = (mediaApi ? mediaApi.event(payload, element) : payload) ?? {};
    const at = payload.currentTarget ?? payload.target;
    const own = at != null && typeof at === 'object';
    if (own) payload.currentTarget = at;
    try {
      if (listener !== 0) root.dispatchEvent(listener, payload);
    } finally {
      if (own) payload.currentTarget = null;
    }
    // A target-only event an element handle listens to: `__bakeNode` names it.
    const node = __BAKE_ELEMENT_API__ ? payload.__bakeNode : null;
    if (__BAKE_ELEMENT_API__ && node != null && refListeners.has(node)) {
      // These events do not bubble here, and their default action (a click's) already ran.
      const target = element(node);
      if (payload.type === 'change') Object.assign(target, payload.target);
      const event = Object.assign({}, payload, {
        target,
        currentTarget: target,
        eventPhase: 2,
        defaultPrevented: false,
        preventDefault() {
          if (payload.cancelable) event.defaultPrevented = true;
        },
        stopPropagation() {},
        stopImmediatePropagation() {
          event.__immediate = true;
        },
      });
      delete event.__bakeNode;
      try {
        // At the target both phases run, capture first.
        runRefListeners(node, payload.type + 'capture', event);
        if (!event.__immediate) runRefListeners(node, payload.type, event);
      } finally {
        event.currentTarget = null;
      }
    }
    return true;
  };
  globalThis.__bakeDispatchEvent = (event) =>
    mount.live && dispatchDomEvent(root, event, adapter.isInactiveListenerError);
  // The props of the last render, for `rerender`.
  let lastProps = {};
  const render = (Component, next) => {
    if (!mount.live) return;
    lastProps = next;
    root.render(Component, next);
  };
  root.rerender = (Component) => render(Component, lastProps);
  if (__BAKE_PHASE_TIMINGS__ && wallNow) timeEntries();
  // The first render is the baked one (docs/design/first-screen-locales.md): no props (the root
  // component's parameter defaults), and while baking, a read of time, randomness, Intl, props
  // or a native member throws (first-screen.js). The host's props follow right after the first
  // commit, as an update.
  const props = globalThis.__bakeInitialProps ?? {};
  const prefetchProbe = globalThis.__bakePrefetchProbe === true;
  const restore = !prefetchProbe && globalThis.__bakeBaking ? installBakeTraps() : null;
  // bake-frame, and bake build's layout preview of an app it bakes (`__bakeBakePreview`, without the
  // traps): the render is recorded before its refs and effects are committed, which need the
  // live host. Nothing after the first render runs in a bake.
  const prepared = !prefetchProbe && (!!restore || globalThis.__bakeBakePreview === true);
  // An app bake.config.ts leaves unbaked (bake: false) has no first screen to match: its first
  // render gets the host's props.
  const excluded = typeof __BAKE_FRAME_EXCLUDED__ !== 'undefined' && __BAKE_FRAME_EXCLUDED__;
  try {
    const first = prefetchProbe
      ? (globalThis.__bakeProbeProps ?? {})
      : excluded
        ? props
        : restore
          ? bakeProps(adapter.reservedRootProps)
          : {};
    if (prepared) {
      const attempt = root.prepare(App, first);
      if (attempt.status === 'prepared') {
        if (signalSession) signalSession.applyBatch(attempt.batch, root, element);
        else post('batch', JSON.stringify(attempt.batch));
      }
    } else {
      render(App, first);
    }
    // While baking: the props the root read (bake build checks them against its parameter
    // defaults), then every value the first render read that a baked first screen cannot know,
    // at once (first-screen.js).
    if (restore) {
      post('firstScreenProps', JSON.stringify(takePropReads()));
      throwIfRead();
    }
  } catch (e) {
    report?.('render', e);
    try {
      unmount();
    } catch {
      // Cleanup cannot replace the original render failure.
    }
    // A render that broke on a stand-in value fails with the reads that caused it, and the error it
    // threw as their cause: a dev build's own reads are not the app's (bake dev reports the error).
    if (restore && e?.name !== 'FirstScreenReads') throwIfRead(e);
    throw e;
  } finally {
    restore?.();
  }
  if (!prefetchProbe && !excluded && !prepared && Object.keys(props).length) setTimeout(() => render(App, props), 0);
  return mount.handle;
}
