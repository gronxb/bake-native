// Runs inside Hermes. Bridges a renderer root to the native host:
//   JS -> native: __host.post('batch' | 'timer' | 'error', json)   (drained by Swift after each call)
//   native -> JS: __bakeDispatch(listenerId, payload), __bakeDispatchEvent(event) (one DOM
//                 event along its capture / bubble path), __bakeTimer(id), __bakeHostEvent(name, payload),
//                 __bakeNet(id, event) (fetch answers, web-fetch.js)
//   installed by the host before this runs: globalThis.native.<Module>.<fn> (JSI functions),
//   __bakeInitialProps (root component props), __bakeEmit(name, payload) (JS -> host events),
//   __bakeReportError({kind, message, stack, code}) (debug cores only: the red error overlay)
import { transform } from './transform.js';
import { createSignalViewRefs } from './signal/view-ref.js';
import { createSignalSession } from './signal/signal-driver.js';
import { installDOMException } from './dom-exception.js';
import { installWebEvents } from './web-events.js';
import { installWebAbort } from './web-abort.js';
import { installWebConsole } from './web-console.js';
import { installWebPerformance } from './web-performance.js';
import { installStructuredClone } from './structured-clone.js';
import { installIdleCallback } from './idle-callback.js';
import { blobBytes, installWebFetch } from './web-fetch.js';
import { installWebSocket } from './web-socket.js';
import { installSignalFetch } from './signal-fetch.js';
import { installWebCrypto } from './web-crypto.js';
import { installDialogs } from './dialogs.js';
import { installVisibility } from './visibility.js';
import { installVisualViewport } from './visual-viewport.js';
import { installElementApi } from './element-api.js';
import { installCanvas } from './signal/canvas.js';
import { installMediaElement } from './media-element.js';
import { installPageElements } from './page-elements.js';
import { installCloseWatcher } from './close-watcher.js';
import { trackUnhandledRejections } from './uncaught-errors.js';
import { transformFunctions, unitOpacity } from './view-ref.js';
import { bakeProps, installBakeTraps, takePropReads, throwIfRead } from './first-screen.js';
import { syncDimensions } from './platform.js';

// Lightweight polyfill for Intl.NumberFormat `notation: 'compact'` and `formatToParts` on
// Hermes iOS/Foundation runtimes where either is missing or ignored. Never runs during baking.
function installIntlNumberFormatPolyfill(g) {
  const I = g.Intl;
  if (!I || typeof I.NumberFormat !== 'function') return;
  const RealNF = I.NumberFormat;
  let needsCompact = false;
  let needsParts = typeof RealNF.prototype.formatToParts !== 'function';
  let needsJpyFullwidth = false;
  try {
    const out = new RealNF('en-US', { notation: 'compact' }).format(1234567);
    if (!/m/i.test(String(out))) needsCompact = true;
  } catch {
    needsCompact = true;
  }
  if (!needsParts) {
    try {
      const ps = new RealNF('en-US', { style: 'currency', currency: 'USD' }).formatToParts(-1234.5);
      if (!Array.isArray(ps) || !ps.some((p) => p && p.type === 'currency') || !ps.some((p) => p.type === 'integer')) {
        needsParts = true;
      }
    } catch {
      needsParts = true;
    }
  }
  try {
    needsJpyFullwidth = String(new RealNF('ja-JP', { style: 'currency', currency: 'JPY' }).format(1)).includes(
      '\u00a5',
    );
  } catch {}
  if (!needsCompact && !needsParts && !needsJpyFullwidth) return;

  function isJaLocale(locales, inst) {
    let loc = Array.isArray(locales) ? locales[0] : locales;
    if (loc == null && inst && typeof inst.resolvedOptions === 'function') {
      try {
        loc = inst.resolvedOptions().locale;
      } catch {}
    }
    if (typeof loc !== 'string') return false;
    const lower = loc.toLowerCase();
    return lower === 'ja' || lower.startsWith('ja-') || lower.startsWith('ja_');
  }

  function shouldNormalizeJpy(locales, opts, inst) {
    if (!needsJpyFullwidth) return false;
    if (opts?.style !== 'currency') return false;
    if (String(opts.currency || '').toUpperCase() !== 'JPY') return false;
    if (opts.currencyDisplay !== undefined && opts.currencyDisplay !== 'symbol') return false;
    return isJaLocale(locales, inst);
  }

  function normalizeJpyStr(s) {
    return typeof s === 'string' ? s.replace(/\u00a5/g, '\uffe5') : s;
  }

  function normalizeJpyParts(parts) {
    return Array.isArray(parts)
      ? parts.map((p) =>
          p && typeof p.value === 'string' && p.value.includes('\u00a5')
            ? { ...p, value: p.value.replace(/\u00a5/g, '\uffe5') }
            : p,
        )
      : parts;
  }

  const meta = new WeakMap();
  const COMPACT_TIERS = [
    [1e12, 'T', ' trillion'],
    [1e9, 'B', ' billion'],
    [1e6, 'M', ' million'],
    [1e3, 'K', ' thousand'],
  ];

  function localeSeparators(locales) {
    let decimal = '.';
    let group = ',';
    try {
      const decStr = new RealNF(locales, { useGrouping: false }).format(1.1);
      const dm = /^1([^\d]+)1$/.exec(decStr);
      if (dm) decimal = dm[1];
    } catch {}
    try {
      const grpStr = new RealNF(locales, { useGrouping: true }).format(1000);
      const gm = /^1([^\d]+)000$/.exec(grpStr);
      if (gm) group = gm[1];
    } catch {}
    return { decimal, group };
  }

  function compactFormatParts(locales, options, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      const s = new RealNF(locales, { ...options, notation: undefined }).format(n);
      return [{ type: Number.isNaN(n) ? 'nan' : 'infinity', value: s }];
    }
    const neg = n < 0 || Object.is(n, -0);
    const abs = Math.abs(n);
    const long = options?.compactDisplay === 'long';
    let divisor = 1;
    let suffix = '';
    for (let i = 0; i < COMPACT_TIERS.length; i++) {
      if (abs >= COMPACT_TIERS[i][0]) {
        divisor = COMPACT_TIERS[i][0];
        suffix = long ? COMPACT_TIERS[i][2] : COMPACT_TIERS[i][1];
        break;
      }
    }
    const scaled = (neg ? -abs : abs) / divisor;
    const baseOpts = { ...options };
    delete baseOpts.notation;
    delete baseOpts.compactDisplay;
    if (baseOpts.maximumFractionDigits === undefined && baseOpts.minimumFractionDigits === undefined && divisor > 1) {
      baseOpts.minimumFractionDigits = 0;
      baseOpts.maximumFractionDigits = Math.abs(scaled) < 10 ? 1 : 0;
    }
    const inner = new RealNF(locales, baseOpts);
    const parts = splitFormattedToParts(inner.format(scaled), locales, baseOpts, scaled);
    if (suffix) parts.push({ type: 'compact', value: suffix });
    return parts;
  }

  function splitFormattedToParts(str, locales, options, value) {
    const n = Number(value);
    if (Number.isNaN(n)) return [{ type: 'nan', value: str }];
    if (!Number.isFinite(n)) {
      const out = [];
      let rest = str;
      if (rest.startsWith('-') || rest.startsWith('\u2212')) {
        out.push({ type: 'minusSign', value: rest[0] });
        rest = rest.slice(1);
      }
      out.push({ type: 'infinity', value: rest });
      return out;
    }
    const { decimal, group } = localeSeparators(locales);
    const style = options?.style || 'decimal';
    const out = [];
    let i = 0;
    const len = str.length;
    const isDigit = (c) => c >= '0' && c <= '9';

    function pushPrefixOrSuffix(seg) {
      if (!seg) return;
      let j = 0;
      while (j < seg.length) {
        const ch = seg[j];
        if (ch === '-' || ch === '\u2212') {
          out.push({ type: 'minusSign', value: ch });
          j++;
        } else if (ch === '+') {
          out.push({ type: 'plusSign', value: ch });
          j++;
        } else if (ch === '%' && style === 'percent') {
          out.push({ type: 'percentSign', value: '%' });
          j++;
        } else if (/\s/.test(ch)) {
          let k = j + 1;
          while (k < seg.length && /\s/.test(seg[k])) k++;
          out.push({ type: 'literal', value: seg.slice(j, k) });
          j = k;
        } else {
          let k = j + 1;
          while (k < seg.length && !/[\s+\-\u2212%]/.test(seg[k])) k++;
          const tok = seg.slice(j, k);
          out.push({
            type: style === 'currency' ? 'currency' : style === 'unit' ? 'unit' : 'literal',
            value: tok,
          });
          j = k;
        }
      }
    }

    // Locate the numeric span (first digit to last digit)
    let firstDigit = -1;
    let lastDigit = -1;
    for (let k = 0; k < len; k++) {
      if (isDigit(str[k])) {
        if (firstDigit === -1) firstDigit = k;
        lastDigit = k;
      }
    }
    if (firstDigit === -1) return [{ type: 'literal', value: str }];

    if (firstDigit > 0) pushPrefixOrSuffix(str.slice(0, firstDigit));

    const numPart = str.slice(firstDigit, lastDigit + 1);
    const decIdx = decimal ? numPart.lastIndexOf(decimal) : -1;
    const intPart = decIdx >= 0 ? numPart.slice(0, decIdx) : numPart;
    const fracPart = decIdx >= 0 ? numPart.slice(decIdx + decimal.length) : '';

    i = 0;
    while (i < intPart.length) {
      if (isDigit(intPart[i])) {
        let j = i + 1;
        while (j < intPart.length && isDigit(intPart[j])) j++;
        out.push({ type: 'integer', value: intPart.slice(i, j) });
        i = j;
      } else if (group && intPart.startsWith(group, i)) {
        out.push({ type: 'group', value: group });
        i += group.length;
      } else {
        out.push({ type: 'group', value: intPart[i] });
        i++;
      }
    }
    if (decIdx >= 0) {
      out.push({ type: 'decimal', value: decimal });
      if (fracPart.length > 0) out.push({ type: 'fraction', value: fracPart });
    }
    if (lastDigit + 1 < len) pushPrefixOrSuffix(str.slice(lastDigit + 1));
    return out;
  }

  function PatchedNumberFormat(locales, options) {
    const opts = options && typeof options === 'object' ? { ...options } : undefined;
    const isCompact = needsCompact && opts?.notation === 'compact';
    let innerOpts = opts;
    if (isCompact) {
      innerOpts = { ...opts };
      delete innerOpts.notation;
      delete innerOpts.compactDisplay;
    }
    const inst = new RealNF(locales, innerOpts);
    const fixJpy = shouldNormalizeJpy(locales, opts, inst);
    meta.set(inst, { locales, options: opts, isCompact, fixJpy });
    if (isCompact) {
      const boundFormat = (value) => {
        const s = compactFormatParts(locales, opts, value)
          .map((p) => p.value)
          .join('');
        return fixJpy ? normalizeJpyStr(s) : s;
      };
      Object.defineProperty(inst, 'format', { value: boundFormat, configurable: true, writable: true });
      const origResolved = typeof inst.resolvedOptions === 'function' ? inst.resolvedOptions.bind(inst) : () => ({});
      inst.resolvedOptions = () => ({
        ...origResolved(),
        notation: 'compact',
        compactDisplay: opts.compactDisplay || 'short',
      });
    } else if (fixJpy) {
      const origFormat = inst.format.bind(inst);
      const boundFormat = (value) => normalizeJpyStr(origFormat(value));
      Object.defineProperty(inst, 'format', { value: boundFormat, configurable: true, writable: true });
    }
    if (needsParts || isCompact) {
      inst.formatToParts = function formatToParts(value) {
        const parts = isCompact
          ? compactFormatParts(locales, opts, value)
          : splitFormattedToParts(inst.format(value), locales, opts, value);
        return fixJpy ? normalizeJpyParts(parts) : parts;
      };
    } else if (fixJpy && typeof inst.formatToParts === 'function') {
      const origFormatToParts = inst.formatToParts.bind(inst);
      inst.formatToParts = function formatToParts(value) {
        return normalizeJpyParts(origFormatToParts(value));
      };
    }
    return inst;
  }
  PatchedNumberFormat.prototype = RealNF.prototype;
  PatchedNumberFormat.supportedLocalesOf = RealNF.supportedLocalesOf;
  if (needsParts) {
    RealNF.prototype.formatToParts = function formatToParts(value) {
      const m = meta.get(this);
      const parts = m?.isCompact
        ? compactFormatParts(m.locales, m.options, value)
        : splitFormattedToParts(this.format(value), m?.locales, m?.options, value);
      return m?.fixJpy ? normalizeJpyParts(parts) : parts;
    };
  }
  I.NumberFormat = PatchedNumberFormat;
}
if (!globalThis.__bakeBaking) {
  installIntlNumberFormatPolyfill(globalThis);
}

// Signal Engine host (`globalThis.__bn`): all mutations, styles, and events go directly
// through `__bn.*` NativeState handles. The JSON `post` fallback serves build-time baking
// and Node VM tests that mount a bundle without a native Signal Engine host.
const signalSession = globalThis.__bn ? createSignalSession(globalThis.__bn) : null;
// Text fields for the keyboard APIs (platform.js FocusedInput, KeyboardController): their tree
// order, the focused one, focus, and each focus change the host reports.
if (signalSession) {
  const focusWatchers = new Set();
  const handle = (id) => (id == null ? null : element(id));
  // The last text field that had focus, kept from launch: pressing a button moves focus off the
  // field before a handler first asks KeyboardController for the next one.
  let lastTextFieldId = null;
  signalSession.setFocusChangeListener((id) => {
    if (id != null && signalSession.isTextField(id)) lastTextFieldId = id;
    for (const fn of [...focusWatchers]) fn(handle(id));
  });
  globalThis.__bakeTextFields = {
    order: () => signalSession.textFieldIds().map(handle),
    active: () => handle(signalSession.activeElementId),
    last: () => handle(lastTextFieldId),
    isTextField: (el) => el != null && signalSession.isTextField(el.id),
    focus: (el) => signalSession.focus(el.id),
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

// --- timers (Signal Engine installs native setTimeout/setInterval/rAF directly in bake_jsi;
// only install fallback shims when running without __bn) ---
let nextTimer = 1;
const timers = new Map();
function schedule(fn, ms, args, repeat, frame = false) {
  if (typeof fn !== 'function') throw new TypeError('Timer callback must be a function');
  const id = nextTimer++;
  const n = Number(ms);
  ms = Number.isFinite(n) && n > 0 ? Math.min(Math.trunc(n), 0x7fffffff) : 0;
  timers.set(id, { fn, args, ms, repeat, frame });
  post('timer', JSON.stringify({ id, ms, frame }));
  return id;
}
function cancel(id) {
  if (id == null) return;
  const num = Math.trunc(Number(id));
  if (Number.isFinite(num)) timers.delete(num);
}
if (!signalSession || typeof globalThis.setTimeout !== 'function') {
  globalThis.setTimeout = (fn, ms, ...args) => schedule(fn, ms, args, false);
  globalThis.setInterval = (fn, ms, ...args) => schedule(fn, ms, args, true);
  globalThis.clearTimeout = globalThis.clearInterval = cancel;
}
globalThis.__bakeTimer = (id, time) => {
  const t = timers.get(id);
  if (!t) return;
  if (t.repeat) post('timer', JSON.stringify({ id, ms: t.ms }));
  else timers.delete(id);
  if (t.frame) t.fn(time);
  else t.fn(...t.args);
};
// Standard Web/JS runtime globals always available in both minimal and full builds:
// DOMException (upgrades bare bake_jsi DOMException), Event / CustomEvent / EventTarget,
// AbortController / AbortSignal (upgrades bare bake_jsi AbortSignal to inherit EventTarget),
// console (WHATWG formatters & methods over the native sink), performance (Timeline & User Timing
// over native performance.now(), skipped during first-screen baking so bake-prelude traps hold),
// structuredClone, and requestIdleCallback / cancelIdleCallback.
installDOMException(globalThis, { force: !globalThis.DOMException?.INDEX_SIZE_ERR });
installWebEvents(globalThis);
{
  const abortProto = typeof globalThis.AbortSignal === 'function' ? globalThis.AbortSignal.prototype : null;
  const abortParent = abortProto ? Object.getPrototypeOf(abortProto) : null;
  const hasCompliantAbort =
    abortProto !== null &&
    typeof globalThis.AbortController === 'function' &&
    ((typeof globalThis.EventTarget === 'function' && abortProto instanceof globalThis.EventTarget) ||
      (abortParent !== null && abortParent !== Object.prototype && typeof abortParent.addEventListener === 'function'));
  const needsAbortUpgrade =
    (typeof globalThis.AbortSignal === 'function' || typeof globalThis.AbortController === 'function') &&
    !hasCompliantAbort;
  installWebAbort(globalThis, { force: needsAbortUpgrade });
}
installWebConsole(globalThis);
if (!globalThis.__bakeBaking) {
  installWebPerformance(globalThis);
}
installStructuredClone(globalThis);
installIdleCallback(globalThis);
// fetch, Request / Response / Headers, AbortController, URL, URLSearchParams, Blob, ...:
// bake_jsi installs native URL/URLSearchParams/DOMException/AbortController/minimal fetch on
// Signal Engine hosts. `installWebFetch` fills in any remaining Web globals (Headers, Request,
// Response, Blob, ...), then `installSignalFetch` upgrades `fetch` on Signal Engine with full
// Headers, AbortSignal, and real-time binary/SSE streaming over `native.HttpStream`.
if (__BAKE_WEB_FETCH__) {
  installWebFetch(globalThis, null);
  if (signalSession) installSignalFetch(globalThis);
  if (__BAKE_WEB_SOCKET__ && signalSession && !globalThis.WebSocket) installWebSocket(globalThis, blobBytes);
}
// CloseWatcher: Android's back, Escape and other close requests (close-watcher.js).
const closeRequest = installCloseWatcher(globalThis, null, signalSession);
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
      signalSession.flushLayoutListeners(mountedRoot);
    }
    if (typeof prevBnHostEvent === 'function') prevBnHostEvent(name, payload);
    return true;
  };
}
// document.visibilityState / hidden / visibilitychange from the host's __bakeVisibility events
// (visibility.js). Bundled only when the app names one (bake build, __BAKE_VISIBILITY__).
if (__BAKE_VISIBILITY__) installVisibility(globalThis, hostListeners);
// visualViewport from the host's __bakeVisualViewport events (visual-viewport.js).
// Bundled only when the app names visualViewport (bake build, __BAKE_VISUAL_VIEWPORT__).
if (__BAKE_VISUAL_VIEWPORT__) installVisualViewport(globalThis, hostListeners);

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
  globalThis.__bakeViewRefs = signalSession
    ? createSignalViewRefs(signalSession)
    : {
        ref(el) {
          return el == null
            ? null
            : {
                $$bakeView: el,
                setTransform(t, y) {
                  if (typeof t === 'number' && y !== undefined) t = transform().translate(t, y);
                  transformFunctions(t);
                  return false;
                },
                setOpacity(o) {
                  unitOpacity(o);
                  return false;
                },
              };
        },
      };
}
let mountedRoot = null;

// --- driver: every accepted commit becomes one batch for the native host ---
const EVENT_ALIASES = { press: 'click', doubleclick: 'dblclick' };
const driver = {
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
        // Destroyed nodes: their handles and addEventListener listeners go (ids are not reused).
        if (elements.size !== 0) {
          for (const c of batch.commands) {
            if (c.op === 'destroy' && elements.has(c.id)) {
              elements.delete(c.id);
              if (__BAKE_ELEMENT_API__) refListeners.delete(c.id);
            }
          }
        }
        mediaApi?.track(batch.commands);
        if (typeof batch.version === 'number') lastBatchVersion = batch.version;
        if (signalSession) {
          signalSession.applyBatch(batch, mountedRoot, element);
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

// --- document.documentElement / document.body (page-elements.js): their writes go to the core as
// `update`s of their reserved ids (batch.oschema).
const PAGE_IDS = [0xfffffff0, 0xfffffff1];
let lastBatchVersion = 0;
/** Sends the page elements' props (`page-elements.js`), as `update`s of their reserved ids. */
function sendPage(elements) {
  if (signalSession) {
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.__index === 1) {
        const props = el.__props();
        const val = props.style?.overflow ?? props.style?.overflowY ?? '';
        signalSession.setRootOverflow(val);
      }
    }
    return;
  }
  const commands = elements.map((el) => ({ op: 'update', id: PAGE_IDS[el.__index], props: el.__props() }));
  // The renderer's last batch version (the core keeps the last one it saw; page batches repeat it).
  const batch = { renderer: 'native', version: lastBatchVersion, commands };
  post('batch', JSON.stringify(batch));
}
// Only in bundles that name document.documentElement or document.body (`bake build`:
// __BAKE_PAGE_ELEMENTS__, fail-closed.ts usesPageElements): the rest pay nothing for it.
if (__BAKE_PAGE_ELEMENTS__) installPageElements(globalThis, sendPage);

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
      if (!el || typeof el.id !== 'number') return false;
      return signalSession.setTransformDirect(el.id, { _pure: 1, _tx: tx, _ty: ty });
    };
  }
}
if (signalSession && !globalThis.__bakeElement) {
  globalThis.__bakeElement = (op, id, a, b) => {
    if (op === 0) {
      const r = signalSession.getRect(id);
      const s = signalSession.getScrollOffset(id);
      const size = signalSession.getScrollSize(id);
      return [
        r.x,
        r.y,
        r.width,
        r.height,
        r.x,
        r.y,
        r.width,
        r.height,
        0,
        0,
        r.width,
        r.height,
        s.x,
        s.y,
        size.width,
        size.height,
        NaN,
      ];
    }
    if (op === 1) {
      signalSession.focus(id);
      return;
    }
    if (op === 2) {
      signalSession.blur(id);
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
    if (op === 6) {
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
    if (!signalSession) return;
    if (xOrOpts && typeof xOrOpts === 'object') {
      signalSession.scrollTo(this.id, xOrOpts.left ?? 0, xOrOpts.top ?? 0, xOrOpts.behavior === 'smooth');
    } else {
      signalSession.scrollTo(this.id, Number(xOrOpts) || 0, Number(y) || 0, false);
    }
  },
  scrollIntoView(arg) {
    if (!signalSession) return;
    signalSession.scrollIntoView(this.id, arg);
  },
  get value() {
    if (Object.prototype.hasOwnProperty.call(this, '__bakeExpandoValue')) return this.__bakeExpandoValue;
    if (signalSession) return signalSession.getControlValue(this.id);
    return undefined;
  },
  set value(v) {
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
    if (__BAKE_POPOVER__) Object.defineProperties(el, Object.getOwnPropertyDescriptors(popoverMembers(id)));
    elements.set(id, el);
  }
  return el;
}
// The Popover and `<dialog>` APIs: the core keeps the top layer and fires `toggle` / `cancel` /
// `close`. Only in bundles that name a member (`bake build`: __BAKE_POPOVER__, fail-closed.ts
// usesPopover).
function popoverMembers(id) {
  return {
    showPopover(options) {
      popover(id, 'show', undefined, options?.source?.id);
    },
    hidePopover() {
      popover(id, 'hide');
    },
    togglePopover(options) {
      const force = typeof options === 'boolean' ? options : options?.force;
      return popover(id, 'toggle', typeof force === 'boolean' ? force : undefined, options?.source?.id);
    },
    showModal() {
      signalSession?.showDialogModal?.(id);
    },
    close(returnValue) {
      signalSession?.closeDialog?.(id, returnValue);
    },
    requestClose(returnValue) {
      signalSession?.requestCloseDialog?.(id, returnValue);
    },
    get returnValue() {
      return signalSession?.getDialogReturnValue?.(id) ?? '';
    },
    set returnValue(v) {
      signalSession?.setDialogReturnValue?.(id, v);
    },
    get open() {
      return Boolean(signalSession?.isDialogOpen?.(id));
    },
  };
}
// `sourceId`: the node that showed the popover (`{ source }`), which a light dismiss treats as
// part of it.
function popover(id, op, force, sourceId) {
  if (!signalSession) return false;
  const rec = signalSession.nodes.get(id);
  const lightDismiss = rec?.props?.popover !== 'manual';
  if (op === 'show') {
    signalSession.showPopover(id, lightDismiss, sourceId);
    return true;
  }
  if (op === 'hide') {
    signalSession.hideOverlay(id);
    return false;
  }
  return signalSession.togglePopover(id, force, lightDismiss, sourceId);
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

/** The adapter supplies render, prepare and dispatchEvent. The host owns the first commit and wire protocol. */
export function mountNative(App, adapter) {
  // bake dev: an update no module accepted evaluates the entry again (hmr-runtime.js), which
  // mounts again. The root that is mounted renders the new component with the props it has; the
  // window, the runtime and every module the update did not reach stay as they are.
  if (typeof __BAKE_DEV__ !== 'undefined' && __BAKE_DEV__ && mountedRoot?.rerender) {
    mountedRoot.rerender(App);
    return;
  }
  const root = adapter.createRoot(driver, {
    scheduleMicrotask: signalSession?.scheduleAfterCommit ?? queueMicrotask,
    onUncaughtError: report && ((e) => report('render', e)),
  });
  mountedRoot = root;
  if (signalSession) {
    if (typeof signalSession.setHostContext === 'function') {
      signalSession.setHostContext(root, element);
    }
    globalThis.__bnDispatch = (key, type, payload, extra) =>
      signalSession.dispatchFromNative(root, element, closeRequest, key, type, payload, extra, mediaApi);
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
  if (root.runInput) {
    for (const name of ['__bakeHostEvent', '__bakeTimer']) {
      const dispatch = globalThis[name];
      globalThis[name] = (...args) => root.runInput(() => dispatch(...args));
    }
  }
  // A target-only event (input, change, scroll, submit, media, ...) goes to the one listener of
  // the element it happened on, so that element is the currentTarget while the listener runs, as
  // in the DOM, and null once dispatch is over. The core sends the element's fields as `target`.
  globalThis.__bakeDispatch = (listener, payload) => {
    // A close request for a CloseWatcher (bake_document::close_watch::CLOSE_WATCHER_LISTENER): a
    // discrete user event, as a click.
    if (listener === -1) {
      if (root.eventScope) root.eventScope('discrete', () => closeRequest(payload.id));
      else closeRequest(payload.id);
      return true;
    }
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
  globalThis.__bakeDispatchEvent = (event) => dispatchDomEvent(root, event, adapter.isInactiveListenerError);
  globalThis.__bakeRoot = root;
  // The props of the last render, for `rerender`.
  let lastProps = {};
  const render = (Component, next) => {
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
    // A render that broke on a stand-in value fails with the reads that caused it, and the error it
    // threw as their cause: a dev build's own reads are not the app's (bake dev reports the error).
    if (restore && e?.name !== 'FirstScreenReads') throwIfRead(e);
    // The first render throws out of the bundle's evaluation; reported as a render error first.
    report?.('render', e);
    throw e;
  } finally {
    restore?.();
  }
  if (!prefetchProbe && !excluded && !prepared && Object.keys(props).length) setTimeout(() => render(App, props), 0);
}
