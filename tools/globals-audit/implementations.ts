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
    specNotes: 'Driven by host frame clock; non-function callbacks return 0 instead of throwing TypeError.',
  },
  cancelAnimationFrame: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes: 'Cancels pending rAF IDs in the JSI host map.',
  },
  console: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'native/jsi/bake_console_format.h'],
    specNotes:
      'Only log, info, warn, error registered at runtime (missing debug, assert, time/timeEnd, trace, group*, count*, table).',
  },
  performance: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp'],
    specNotes:
      'Only performance.now() is implemented (no timeOrigin, mark, measure, getEntries*, PerformanceObserver).',
  },
  crypto: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-crypto.js'],
    specNotes: 'OS CSPRNG getRandomValues() and randomUUID() only; no crypto.subtle.',
  },
  Worker: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_worker.cpp', 'native/jsi/bake_clone.cpp'],
    specNotes:
      'Bundled Hermes worker subset (structured clone subset; no SharedArrayBuffer, nested Worker, or HTTP importScripts).',
  },
  DOMException: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/dom-exception.js'],
    specNotes: 'Subset of standard error names/legacy codes (ABORT_ERR, TIMEOUT_ERR, DataCloneError, etc.).',
  },
  AbortController: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-fetch.js'],
    specNotes: 'Supports signal + abort(reason); signal does not inherit from a global EventTarget yet.',
  },
  AbortSignal: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-fetch.js'],
    specNotes:
      'Supports abort(), timeout(), any(), throwIfAborted(), onabort, add/removeEventListener("abort"); no EventTarget base class.',
  },
  URL: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-fetch.js'],
    specNotes:
      'Rust-backed URL parser with parse()/canParse() and searchParams; no createObjectURL()/revokeObjectURL().',
  },
  URLSearchParams: {
    provider: 'bake-jsi',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/web-fetch.js'],
    specNotes: 'Core WHATWG URLSearchParams methods (size, append, delete, get, getAll, has, set, sort, iterators).',
  },

  // --- BakeNative JSI base + JS runtime upgrade ---
  fetch: {
    provider: 'bake-jsi+js',
    specCoverage: 'partial',
    sources: ['native/jsi/bake_jsi.cpp', 'packages/core/src/signal-fetch.js', 'packages/core/src/web-fetch.js'],
    specNotes:
      'Buffered request bodies and byte-stream responses (FetchByteStream); no ReadableStream request bodies, browser cache/CORS/cookie policies.',
  },

  // --- BakeNative JS runtime (`packages/core/src/`) ---
  Headers: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-fetch.js'],
    specNotes: 'Core Fetch Headers API (append/delete/get/getSetCookie/has/set/iterators); simplified guard modes.',
  },
  Request: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-fetch.js'],
    specNotes:
      'Buffered BodyInit request subset; browser-only fields (cache, mode, credentials, integrity) are stored but not enforced as browser policies.',
  },
  Response: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-fetch.js', 'packages/core/src/signal-fetch.js'],
    specNotes:
      'Supports text/json/arrayBuffer/bytes/blob/clone + error()/json()/redirect(); response.body is FetchByteStream, not full WHATWG ReadableStream.',
  },
  Blob: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-fetch.js', 'packages/core/src/web-files.js'],
    specNotes: 'In-memory Blob (size, type, slice, text, arrayBuffer, bytes); no Blob.stream().',
  },
  File: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-files.js'],
    specNotes: 'In-memory File subclass of Blob (name, lastModified); no webkitRelativePath or stream().',
  },
  FormData: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-files.js'],
    specNotes: 'In-memory multipart key/value & Blob/File entries; no HTMLFormElement constructor binding.',
  },
  FileReader: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/file-reader.js'],
    specNotes:
      'Supports readAsArrayBuffer/Text/DataURL/BinaryString, abort(), and load* events; UTF-8 text decoding subset.',
  },
  WebSocket: {
    provider: 'bake-js',
    specCoverage: 'partial',
    sources: ['packages/core/src/web-socket.js'],
    specNotes:
      'Native host WebSocket transport with binaryType "blob"|"arraybuffer"; simplified EventTarget listener options.',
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
