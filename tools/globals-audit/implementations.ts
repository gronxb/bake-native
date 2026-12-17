import type { BakeImplementationMeta, BakeProvider } from './types.ts';

/**
 * Standard Web globals built into Hermes itself (not implemented by BakeNative).
 * `bake_jsi.cpp` / `web-fetch.js` only keep fallbacks when the VM omits them.
 */
export const HERMES_BUILTIN_WEB_GLOBALS = new Set<string>([
  'atob',
  'btoa',
  'TextEncoder',
  'TextDecoder',
  'queueMicrotask',
]);

/**
 * Verified implementation provenance and spec-conformance caveats for every standard global
 * that BakeNative implements directly (via JSI C++/Rust or JS runtime) or that Hermes ships
 * only as a partial subset (such as `Intl`).
 *
 * Adding a new custom global without registering it here triggers the
 * `custom-global-missing-spec-metadata` drift so "present/green" is never mistaken for
 * full W3C/WHATWG spec compliance.
 */
export const BAKE_IMPLEMENTATIONS: Record<string, BakeImplementationMeta> = {
  // --- Hermes partial built-in ---
  Intl: {
    provider: 'hermes',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_intl.h', 'packages/core/src/locale.js'],
    specNotes:
      'Hermes ICU subset only: Collator, DateTimeFormat, NumberFormat, getCanonicalLocales (no PluralRules, RelativeTimeFormat, ListFormat, DisplayNames, Segmenter, Locale, DurationFormat).',
  },

  // --- BakeNative C++/Rust JSI (`native/jsi/`) ---
  setTimeout: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Function callbacks and delay args only (no string code eval; no HTML nested-timer 4ms clamping).',
  },
  clearTimeout: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Numeric timer IDs scheduled by BakeNative JSI timers.',
  },
  setInterval: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Function callbacks and delay args only (no string code eval; no HTML nested-timer 4ms clamping).',
  },
  clearInterval: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Shares numeric timer table with clearTimeout.',
  },
  requestAnimationFrame: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Driven by host frame clock with strict function callback validation.',
  },
  cancelAnimationFrame: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Cancels pending rAF IDs in the JSI host map.',
  },
  crypto: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-crypto.js'],
    specNotes:
      'OS CSPRNG getRandomValues() (with 65536-byte QuotaExceededError and TypeMismatchError validation) and randomUUID() only; no crypto.subtle.',
  },
  Worker: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_worker.cpp', 'native/jsi/bake_clone.cpp'],
    specNotes:
      'Bundled Hermes worker subset (structured clone subset; no SharedArrayBuffer, nested Worker, or HTTP importScripts).',
  },
  DOMException: {
    provider: 'bake-jsi+js',
    specCoverage: 'full',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/dom-exception.js'],
    specNotes:
      'WHATWG WebIDL DOMException with all 25 legacy constants, WHATWG Error Names Table codes (0 for DOMStringSizeError/NoDataAllowedError/ValidationError), WeakMap brand checks, and Node/Bun { name, cause } options extension.',
  },
  AbortController: {
    provider: 'bake-jsi+js',
    specCoverage: 'full',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-abort.js', 'packages/core/src/host-runtime.js'],
    specNotes:
      'WHATWG DOM AbortController whose signal inherits from EventTarget with WeakMap brand checks and spec-compliant abort propagation.',
  },
  AbortSignal: {
    provider: 'bake-jsi+js',
    specCoverage: 'full',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-abort.js', 'packages/core/src/host-runtime.js'],
    specNotes:
      'WHATWG DOM AbortSignal extending EventTarget with abort(), timeout() (unobserved timer unref), WeakRef-backed any(), throwIfAborted(), and onabort.',
  },
  URL: {
    provider: 'bake-jsi+js',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'native/rust/crates/bake-core/src/url_ffi.rs', 'packages/core/src/web-url.js'],
    specNotes:
      'WHATWG URL parser (full UTS #46 IDNA/Punycode, IPv4/IPv6, parse()/canParse(), live searchParams; 100% WPT urltestdata/setters/toascii on main thread; Rust url_ffi fallback in bare/Worker runtimes); no createObjectURL()/revokeObjectURL().',
  },
  URLSearchParams: {
    provider: 'bake-jsi+js',
    specCoverage: 'full',
    sources: ['native/jsi/bake_jsi.cpp', 'native/rust/crates/bake-core/src/url_ffi.rs', 'packages/core/src/web-url.js'],
    specNotes:
      'WHATWG URLSearchParams (size, append, delete(name, value), get, getAll, has(name, value), set, sort, live iterators, WeakMap brand checks).',
  },

  // --- BakeNative JSI base + JS runtime upgrade ---
  console: {
    provider: 'bake-jsi+js',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'native/jsi/bake_console_format.h', 'packages/core/src/web-console.js'],
    specNotes:
      'WHATWG Console (all 18 methods + %s/%d/%i/%f/%o/%O/%c formatting on main thread; Worker uses bare JSI subset); no DevTools timeStamp/createTask.',
  },
  performance: {
    provider: 'bake-jsi+js',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-performance.js'],
    specNotes:
      'W3C HR-Time (now, timeOrigin, toJSON), User Timing L3 (mark, measure, clear*), and Performance Timeline (getEntries*, PerformanceObserver) extending EventTarget on main thread (Worker has bare now/timeOrigin); no Navigation/Resource/Event Timing or memory.',
  },
  fetch: {
    provider: 'bake-jsi+js',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/signal-fetch.js', 'packages/core/src/web-fetch.js'],
    specNotes:
      'Buffered request bodies and byte-stream responses (FetchByteStream); no ReadableStream request bodies, browser cache/CORS/cookie policies.',
  },

  // --- BakeNative JS runtime (`packages/core/src/`) ---
  Event: {
    provider: 'bake-js',
    specCoverage: 'full',
    sources: ['packages/core/src/web-events.js'],
    specNotes:
      'WHATWG DOM Event (phases, composedPath, stopPropagation, stopImmediatePropagation, preventDefault, cancelBubble, returnValue, initEvent, isTrusted).',
  },
  CustomEvent: {
    provider: 'bake-js',
    specCoverage: 'full',
    sources: ['packages/core/src/web-events.js'],
    specNotes: 'WHATWG DOM CustomEvent subclass of Event with detail and initCustomEvent().',
  },
  EventTarget: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-events.js'],
    specNotes:
      'WHATWG DOM EventTarget (capture, once, passive, AbortSignal cleanup, handleEvent objects, WeakMap brand checks, dispatchEvent); single-target only (no DOM ancestor tree / global reportError).',
  },
  structuredClone: {
    provider: 'bake-jsi+js',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'native/jsi/bake_clone.cpp', 'packages/core/src/structured-clone.js'],
    specNotes:
      'WHATWG HTML structuredClone() backed by JS runtime on main thread (cyclic/shared refs, ArrayBuffer transfer, resizable buffers, TypedArrays, lone UTF-16 surrogates, Date, RegExp, Map, Set, Error/AggregateError/DOMException+cause, Blob/File) and C++ bake_clone.cpp in Workers; no MessagePort/ImageBitmap.',
  },
  requestIdleCallback: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/idle-callback.js'],
    specNotes:
      'W3C Cooperative Scheduling requestIdleCallback simulated via setTimeout with WeakMap-branded IdleDeadline (didTimeout, timeRemaining capped at 50ms) and timeout option (not tied to native frame idle budget).',
  },
  cancelIdleCallback: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/idle-callback.js'],
    specNotes: 'Cancels pending requestIdleCallback handles.',
  },
  Performance: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-performance.js'],
    specNotes:
      'W3C HR-Time, User Timing Level 3, and Performance Timeline Level 2 class extending EventTarget; no Navigation/Resource/Event Timing.',
  },
  PerformanceEntry: {
    provider: 'bake-js',
    specCoverage: 'full',
    sources: ['packages/core/src/web-performance.js'],
    specNotes: 'W3C PerformanceEntry base class (name, entryType, startTime, duration, toJSON).',
  },
  PerformanceMark: {
    provider: 'bake-js',
    specCoverage: 'full',
    sources: ['packages/core/src/web-performance.js'],
    specNotes: 'W3C User Timing Level 3 PerformanceMark with structured-cloned detail and startTime.',
  },
  PerformanceMeasure: {
    provider: 'bake-js',
    specCoverage: 'full',
    sources: ['packages/core/src/web-performance.js'],
    specNotes: 'W3C User Timing Level 3 PerformanceMeasure with structured-cloned detail.',
  },
  PerformanceObserver: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-performance.js'],
    specNotes:
      'W3C PerformanceObserver (observe with type/entryTypes/buffered, disconnect, takeRecords, supportedEntryTypes: ["mark", "measure"]).',
  },
  PerformanceObserverEntryList: {
    provider: 'bake-js',
    specCoverage: 'full',
    sources: ['packages/core/src/web-performance.js'],
    specNotes: 'W3C PerformanceObserverEntryList (getEntries, getEntriesByName, getEntriesByType).',
  },
  Headers: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-headers.js'],
    specNotes:
      'WHATWG Fetch Headers with token/ByteString validation, live sorted pair iterators, getSetCookie(), and request/response/immutable guards.',
  },
  Request: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-fetch.js', 'packages/core/src/web-headers.js', 'packages/core/src/web-files.js'],
    specNotes:
      'Buffered BodyInit request subset with formData() parsing; browser-only fields (cache, mode, credentials, integrity) are stored but not enforced as browser policies.',
  },
  Response: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-fetch.js', 'packages/core/src/signal-fetch.js', 'packages/core/src/web-files.js'],
    specNotes:
      'Supports text/json/arrayBuffer/bytes/blob/formData/clone + error()/json()/redirect(); response.body is FetchByteStream on fetched responses (not full WHATWG ReadableStream; reading .body on constructed non-null responses throws).',
  },
  Blob: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-files.js'],
    specNotes: 'In-memory Blob (size, type, endings, slice, text, arrayBuffer, bytes); no Blob.stream().',
  },
  File: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-files.js'],
    specNotes: 'In-memory File subclass of Blob (name, lastModified, webkitRelativePath); no File.stream().',
  },
  FormData: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-files.js'],
    specNotes:
      'In-memory multipart/urlencoded FormData with live WebIDL iterators and Response/Request.formData() parsing; no HTMLFormElement constructor binding.',
  },
  FileReader: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/file-reader.js'],
    specNotes:
      'Supports readAsArrayBuffer/Text/DataURL/BinaryString, abort(), and load* events with self-contained base64; UTF-8 text decoding subset.',
  },
  WebSocket: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-socket.js'],
    specNotes:
      'Native host WebSocket transport with protocol/close-code validation and binaryType "blob"|"arraybuffer".',
  },
  alert: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/dialogs.js'],
    specNotes: 'Non-blocking native dialog returning Promise<void> instead of blocking synchronously as on the web.',
  },
  confirm: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/dialogs.js'],
    specNotes: 'Non-blocking native dialog returning Promise<boolean> instead of synchronous boolean.',
  },
  prompt: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/dialogs.js'],
    specNotes: 'Non-blocking native dialog returning Promise<string | null> instead of synchronous string | null.',
  },
  CloseWatcher: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/close-watcher.js'],
    specNotes:
      'Android back / Escape close requests; unlike Chromium, cancel is always cancelable and watchers are never grouped.',
  },
  visualViewport: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/visual-viewport.js'],
    specNotes:
      'Exposes width, height, offset*, page*, scale and resize/scroll events; no pinch-zoom visual offset parity on all hosts.',
  },
  getComputedStyle: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/element-api.js'],
    specNotes:
      'Answers only the allowlisted properties in native-support.json (element.computedStyle) plus CSS custom properties (--*); no pseudoElement argument.',
  },
};

export function isCustomBakeProvider(provider: BakeProvider): boolean {
  return provider === 'bake-jsi' || provider === 'bake-jsi+js' || provider === 'bake-js';
}

export function resolveBakeImplementation(
  name: string,
  category: 'ecmascript' | 'web-standard',
  inBake: boolean,
  isCanvasOnly: boolean,
): BakeImplementationMeta | null {
  if (!inBake || isCanvasOnly) return null;
  const explicit = BAKE_IMPLEMENTATIONS[name];
  if (explicit) return explicit;
  if (category === 'ecmascript' || HERMES_BUILTIN_WEB_GLOBALS.has(name)) {
    return {
      provider: 'hermes',
      specCoverage: 'engine',
      sources: ['Hermes VM built-in'],
      specNotes: null,
    };
  }
  return null;
}
