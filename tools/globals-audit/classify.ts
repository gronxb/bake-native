import { resolveBakeImplementation } from './implementations.ts';
import { auditApiSurfaces } from './surface-audit.ts';
import type {
  AuditReport,
  AuditSummary,
  BakeLatestDump,
  BakeLayer,
  BakeProvider,
  ClassifiedRuntime,
  DecisionRecord,
  DecisionsFile,
  DriftIssue,
  GlobalAuditRow,
  GlobalCategory,
  MemberAuditRow,
  NativeSupportGlobalsSpec,
  RnBaselineDump,
  RuntimeSnapshot,
  SpecCoverage,
  WebDomain,
} from './types.ts';

/** Standard ECMAScript built-in globals (ECMA-262 + ECMA-402). */
export const ECMASCRIPT_GLOBALS = new Set<string>([
  // Value properties
  'Infinity',
  'NaN',
  'undefined',
  'globalThis',
  // Function properties
  'eval',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'unescape',
  // Fundamental objects
  'Object',
  'Function',
  'Boolean',
  'Symbol',
  // Error objects
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  // Numbers and dates
  'Number',
  'BigInt',
  'Math',
  'Date',
  // Text processing
  'String',
  'RegExp',
  // Indexed collections
  'Array',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'BigInt64Array',
  'BigUint64Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  // Keyed collections
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  // Structured data
  'ArrayBuffer',
  'SharedArrayBuffer',
  'Atomics',
  'DataView',
  'JSON',
  // Managing memory
  'WeakRef',
  'FinalizationRegistry',
  // Control abstraction & reflection
  'Promise',
  'Iterator',
  'Proxy',
  'Reflect',
  // ECMA-402 Intl
  'Intl',
]);

/** Non-standard globals emitted by the Hermes JS engine itself. */
export const HERMES_ENGINE_GLOBALS = new Set<string>([
  '$SHBuiltin',
  'HermesAsyncIteratorsInternal',
  'HermesInternal',
  'QuitError',
  'TimeoutError',
  'gc',
  'print',
  // Hermes leaks Intl constructors onto globalThis
  'Collator',
  'DateTimeFormat',
  'NumberFormat',
]);

/** Known React Native / Metro / Expo host & bundler internals. */
const RN_INTERNAL_EXACT = new Set<string>([
  'ErrorUtils',
  '__BUNDLE_START_TIME__',
  '__DEV__',
  '__METRO_GLOBAL_PREFIX__',
  '__blobCollectorProvider',
  '__c',
  '__d',
  '__fbBatchedBridge',
  '__fbGenNativeModule',
  '__fetchSegment',
  '__nativeComponentRegistry__hasComponent',
  '__r',
  '__rctDeviceEventEmitter',
  '__registerSegment',
  '__turboModuleProxy',
  'nativeCallSyncHook',
  'nativeFabricUIManager',
  'nativeFlushQueueImmediate',
  'nativeLoggingHook',
  'nativeModuleProxy',
  'nativePerformanceNow',
  'nativeQPLTimestamp',
  'nativeRuntimeScheduler',
  'regeneratorRuntime',
]);

const RN_INTERNAL_PREFIXES = ['RN$', '__fb', '__rct', '__metro', '__EXPO', '__expo', 'native'];

/** Known BakeNative host & runtime internals. */
const BAKE_INTERNAL_EXACT = new Set<string>(['native', '__host']);
const BAKE_INTERNAL_PREFIXES = ['__bn', '__bake', '__BAKE', '__host'];

/** Domain grouping for framework-independent standard Web / JS runtime globals. */
export const WEB_STANDARD_DOMAINS: Record<string, WebDomain> = {
  // Timers & scheduling
  setTimeout: 'timers',
  clearTimeout: 'timers',
  setInterval: 'timers',
  clearInterval: 'timers',
  requestAnimationFrame: 'timers',
  cancelAnimationFrame: 'timers',
  queueMicrotask: 'timers',
  setImmediate: 'timers',
  clearImmediate: 'timers',
  requestIdleCallback: 'timers',
  cancelIdleCallback: 'timers',
  // Encoding & URL
  atob: 'encoding-url',
  btoa: 'encoding-url',
  TextEncoder: 'encoding-url',
  TextDecoder: 'encoding-url',
  URL: 'encoding-url',
  URLSearchParams: 'encoding-url',
  // Network & files
  fetch: 'network-files',
  Request: 'network-files',
  Response: 'network-files',
  Headers: 'network-files',
  AbortController: 'network-files',
  AbortSignal: 'network-files',
  WebSocket: 'network-files',
  XMLHttpRequest: 'network-files',
  FormData: 'network-files',
  Blob: 'network-files',
  File: 'network-files',
  FileReader: 'network-files',
  EventSource: 'network-files',
  // Events
  Event: 'events',
  CustomEvent: 'events',
  EventTarget: 'events',
  // Console & Performance
  console: 'console-performance',
  performance: 'console-performance',
  Performance: 'console-performance',
  PerformanceEntry: 'console-performance',
  PerformanceEventTiming: 'console-performance',
  PerformanceLongTaskTiming: 'console-performance',
  PerformanceMark: 'console-performance',
  PerformanceMeasure: 'console-performance',
  PerformanceObserver: 'console-performance',
  PerformanceObserverEntryList: 'console-performance',
  PerformanceResourceTiming: 'console-performance',
  EventCounts: 'console-performance',
  TaskAttributionTiming: 'console-performance',
  // Error, crypto, worker, structured cloning
  DOMException: 'error-crypto-worker',
  crypto: 'error-crypto-worker',
  Worker: 'error-crypto-worker',
  structuredClone: 'error-crypto-worker',
  // UI, dialogs, viewport, styles
  alert: 'ui-dialogs-viewport',
  confirm: 'ui-dialogs-viewport',
  prompt: 'ui-dialogs-viewport',
  CloseWatcher: 'ui-dialogs-viewport',
  visualViewport: 'ui-dialogs-viewport',
  getComputedStyle: 'ui-dialogs-viewport',
  // Global aliases & env
  window: 'env-aliases',
  self: 'env-aliases',
  global: 'env-aliases',
  navigator: 'env-aliases',
  process: 'env-aliases',
  // DOM & Geometry
  DOMRect: 'dom-geometry',
  DOMRectReadOnly: 'dom-geometry',
  DOMRectList: 'dom-geometry',
  Node: 'dom-geometry',
  Element: 'dom-geometry',
  HTMLElement: 'dom-geometry',
  Document: 'dom-geometry',
  CharacterData: 'dom-geometry',
  Text: 'dom-geometry',
  NodeList: 'dom-geometry',
  HTMLCollection: 'dom-geometry',
  IntersectionObserver: 'dom-geometry',
  MutationObserver: 'dom-geometry',
  ResizeObserver: 'dom-geometry',
};

/** Globals installed only when WebGPU `<canvas>` (`__BAKE_CANVAS__`) is bundled, not general-purpose. */
const BAKE_CANVAS_ONLY_GLOBALS = new Set<string>(['navigator', 'self']);

/** Key global objects whose member methods/properties are audited side-by-side. */
export const AUDITED_MEMBER_OBJECTS = ['console', 'performance', 'Intl', 'crypto'] as const;

/** Internal/private RN properties on audited objects that should be ignored in standard member lists. */
function isInternalMember(objName: string, member: string): boolean {
  if (member === 'constructor') return true;
  if (member.startsWith('_')) return true;
  if (objName === 'performance' && member === 'rnStartupTiming') return true;
  return false;
}

export function classifyGlobal(name: string, runtime: 'react-native' | 'bakenative'): GlobalCategory {
  if (ECMASCRIPT_GLOBALS.has(name)) return 'ecmascript';
  if (HERMES_ENGINE_GLOBALS.has(name)) return 'engine-internal';
  if (runtime === 'react-native') {
    if (RN_INTERNAL_EXACT.has(name) || RN_INTERNAL_PREFIXES.some((p) => name.startsWith(p))) {
      return 'framework-internal';
    }
  } else {
    if (BAKE_INTERNAL_EXACT.has(name) || BAKE_INTERNAL_PREFIXES.some((p) => name.startsWith(p))) {
      return 'framework-internal';
    }
  }
  return 'web-standard';
}

export function classifyRuntimeSnapshot(
  snapshot: RuntimeSnapshot,
  runtime: 'react-native' | 'bakenative',
): ClassifiedRuntime {
  const ecmascript: string[] = [];
  const webStandard: string[] = [];
  const engineInternal: string[] = [];
  const frameworkInternal: string[] = [];

  for (const name of [...snapshot.ownNames].sort()) {
    const cat = classifyGlobal(name, runtime);
    if (cat === 'ecmascript') ecmascript.push(name);
    else if (cat === 'web-standard') webStandard.push(name);
    else if (cat === 'engine-internal') engineInternal.push(name);
    else frameworkInternal.push(name);
  }

  return {
    total: snapshot.ownNames.length,
    ecmascript,
    webStandard,
    engineInternal,
    frameworkInternal,
  };
}

function getObjectMembers(snapshot: RuntimeSnapshot | null, objName: string): Set<string> {
  if (!snapshot) return new Set();
  const entry = snapshot.entries[objName];
  if (!entry || !entry.subKeys) return new Set();
  const members = new Set<string>();
  for (const k of [...entry.subKeys.own, ...entry.subKeys.proto]) {
    if (!isInternalMember(objName, k)) members.add(k);
  }
  return members;
}

function resolveNativeSupportStatus(
  name: string,
  spec: NativeSupportGlobalsSpec,
): 'allowed' | 'hermesInternal' | 'unsupported' | 'unlisted' {
  const allowed = new Set<string>([...spec.hermes, ...spec.runtime, ...Object.values(spec.bundles).flat(), 'Intl']);
  if (allowed.has(name)) return 'allowed';
  if (spec.hermesInternal.includes(name)) return 'hermesInternal';
  if (name in spec.unsupported) return 'unsupported';
  return 'unlisted';
}

function formatInstead(instead: string | Record<string, string> | undefined): string | null {
  if (!instead) return null;
  if (typeof instead === 'string') return instead;
  return Object.entries(instead)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');
}

function resolveBakeLayer(name: string, bake: BakeLatestDump): BakeLayer {
  if (bake.bare.ownNames.includes(name)) return 'bare';
  if (bake.minimal.ownNames.includes(name)) return 'minimal';
  if (bake.full.ownNames.includes(name)) {
    return BAKE_CANVAS_ONLY_GLOBALS.has(name) ? 'canvas-only' : 'on-demand';
  }
  return 'absent';
}

function resolveRnStage(name: string, rn: RnBaselineDump | null): 'native' | 'setup-env' | 'mount' | 'absent' {
  if (!rn) return 'absent';
  if (rn.before.ownNames.includes(name)) return 'native';
  if (rn.afterSetupEnv.ownNames.includes(name)) return 'setup-env';
  if (rn.afterMount.ownNames.includes(name)) return 'mount';
  return 'absent';
}

export function buildAuditReport(opts: {
  rn: RnBaselineDump | null;
  bake: BakeLatestDump;
  nativeSupport: NativeSupportGlobalsSpec;
  decisions: DecisionsFile;
  generatedAt?: string;
}): AuditReport {
  const { rn, bake, nativeSupport, decisions } = opts;
  const generatedAt = opts.generatedAt ?? new Date().toISOString();

  const rnClassified = rn ? classifyRuntimeSnapshot(rn.afterMount, 'react-native') : null;
  const bakeClassified = classifyRuntimeSnapshot(bake.full, 'bakenative');

  const esNames = new Set<string>([...(rnClassified?.ecmascript ?? []), ...bakeClassified.ecmascript]);
  const webNames = new Set<string>([...(rnClassified?.webStandard ?? []), ...bakeClassified.webStandard]);
  // Also include explicitly planned globals from decisions.json even if neither runtime has them yet (e.g. structuredClone)
  for (const [name, dec] of Object.entries(decisions.globals)) {
    if (dec.status === 'planned' && !esNames.has(name) && !webNames.has(name)) {
      if (ECMASCRIPT_GLOBALS.has(name)) esNames.add(name);
      else webNames.add(name);
    }
  }

  const buildRow = (name: string, category: 'ecmascript' | 'web-standard'): GlobalAuditRow => {
    const rnStage = resolveRnStage(name, rn);
    const bakeLayer = resolveBakeLayer(name, bake);
    const inRn = rnStage !== 'absent';
    const inBake = bakeLayer !== 'absent';
    const supportStatus = resolveNativeSupportStatus(name, nativeSupport);
    const explicit: DecisionRecord | undefined = decisions.globals[name];
    const unsupportedMeta = nativeSupport.unsupported[name];

    let decision = explicit?.status;
    if (!decision) {
      if (category === 'ecmascript') {
        decision =
          inBake && supportStatus === 'allowed'
            ? 'supported'
            : supportStatus === 'hermesInternal'
              ? 'wontfix'
              : 'unclassified';
      } else if (inBake && bakeLayer !== 'canvas-only' && supportStatus === 'allowed') {
        decision = 'supported';
      } else if (supportStatus === 'unsupported') {
        decision = 'wontfix';
      } else {
        decision = 'unclassified';
      }
    }

    const readyToGraduate =
      decision === 'planned' && inBake && bakeLayer !== 'canvas-only' && supportStatus === 'allowed';

    const impl = resolveBakeImplementation(name, category, inBake, bakeLayer === 'canvas-only');
    let bakeProvider: BakeProvider = 'absent';
    let specCoverage: SpecCoverage = 'absent';
    let implementationSources: string[] = [];
    let specNotes: string | null = null;
    if (bakeLayer === 'canvas-only') {
      bakeProvider = 'canvas-only';
      specCoverage = 'partial';
      implementationSources = ['packages/core/src/signal/canvas.js'];
      specNotes = 'Injected only when __BAKE_CANVAS__ is enabled; blocked in general native bundles.';
    } else if (impl) {
      bakeProvider = impl.provider;
      specCoverage = impl.specCoverage;
      implementationSources = impl.sources;
      specNotes = impl.specNotes;
    } else if (inBake) {
      // Live in BakeNative without a registered Hermes or custom JSI/JS provider entry
      bakeProvider = bakeLayer === 'bare' ? 'bake-jsi' : 'bake-js';
      specCoverage = 'unverified';
    }

    return {
      name,
      category,
      domain: category === 'ecmascript' ? 'ecmascript' : (WEB_STANDARD_DOMAINS[name] ?? 'other'),
      inRn,
      rnStage,
      inBake,
      bakeLayer,
      bakeProvider,
      specCoverage,
      implementationSources,
      specNotes,
      inNativeSupport: supportStatus,
      decision,
      priority: explicit?.priority ?? null,
      note: explicit?.note ?? unsupportedMeta?.why ?? null,
      instead: explicit?.instead ?? formatInstead(unsupportedMeta?.instead),
      readyToGraduate,
    };
  };

  const ecmascriptRows = [...esNames].sort().map((n) => buildRow(n, 'ecmascript'));
  const webRows = [...webNames].sort().map((n) => buildRow(n, 'web-standard'));

  // Audit sub-members on key standard global objects
  const memberRows: MemberAuditRow[] = [];
  for (const objName of AUDITED_MEMBER_OBJECTS) {
    const rnMembers = getObjectMembers(rn?.afterMount ?? null, objName);
    const bakeMembers = getObjectMembers(bake.full, objName);
    const specMembers = new Set<string>(
      objName === 'console'
        ? nativeSupport.console
        : objName === 'crypto'
          ? nativeSupport.crypto
          : objName === 'performance'
            ? (nativeSupport.members?.performance ?? ['now']).filter(
                (m) =>
                  (m !== 'addEventListener' && m !== 'removeEventListener' && m !== 'dispatchEvent') ||
                  bakeMembers.has(m) ||
                  rnMembers.has(m),
              )
            : objName === 'Intl'
              ? ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales']
              : [],
    );
    const decisionMap = decisions.members[objName] ?? {};
    const allMembers = new Set<string>([...rnMembers, ...bakeMembers, ...specMembers, ...Object.keys(decisionMap)]);
    for (const member of [...allMembers].sort()) {
      const inRn = rnMembers.has(member);
      const inBake = bakeMembers.has(member);
      const fullKey = `${objName}.${member}`;
      const unsupportedMember = nativeSupport.memberUnsupported?.[fullKey] ?? nativeSupport.unsupported?.[fullKey];
      const inNativeSupport = specMembers.has(member) ? 'allowed' : unsupportedMember ? 'unsupported' : 'unlisted';
      const explicit = decisionMap[member];
      const decision = explicit?.status ?? (inBake ? 'supported' : 'unclassified');
      const readyToGraduate = decision === 'planned' && inBake;
      memberRows.push({
        object: objName,
        member,
        inRn,
        inBake,
        inNativeSupport,
        decision,
        priority: explicit?.priority ?? null,
        note: explicit?.note ?? null,
        readyToGraduate,
      });
    }
  }

  const surfaceResult = auditApiSurfaces(bake.full, nativeSupport);
  const drifts = detectDrifts({
    ecmascriptRows,
    webRows,
    memberRows,
    bake,
    nativeSupport,
    surfaceDrifts: surfaceResult.drifts,
  });

  const allOfficialBakeRows = [...ecmascriptRows, ...webRows].filter((r) => r.inBake && r.bakeLayer !== 'canvas-only');

  const summary: AuditSummary = {
    rnTotal: rnClassified?.total ?? 0,
    rnEcmascript: rnClassified?.ecmascript.length ?? 0,
    rnWebStandard: rnClassified?.webStandard.length ?? 0,
    rnEngineInternal: rnClassified?.engineInternal.length ?? 0,
    rnFrameworkInternal: rnClassified?.frameworkInternal.length ?? 0,
    bakeTotal: bakeClassified.total,
    bakeEcmascript: bakeClassified.ecmascript.length,
    bakeWebStandard: bakeClassified.webStandard.length,
    bakeEngineInternal: bakeClassified.engineInternal.length,
    bakeFrameworkInternal: bakeClassified.frameworkInternal.length,
    bakeHermesBuiltin: allOfficialBakeRows.filter((r) => r.bakeProvider === 'hermes').length,
    bakeJsiImplemented: allOfficialBakeRows.filter((r) => r.bakeProvider === 'bake-jsi').length,
    bakeJsiAndJsImplemented: allOfficialBakeRows.filter((r) => r.bakeProvider === 'bake-jsi+js').length,
    bakeJsImplemented: allOfficialBakeRows.filter((r) => r.bakeProvider === 'bake-js').length,
    bakePartialSpec: allOfficialBakeRows.filter((r) => r.specCoverage === 'partial').length,
    standardUnionTotal: ecmascriptRows.length + webRows.length,
    ecmascriptSupported: ecmascriptRows.filter((r) => r.decision === 'supported' && r.inBake).length,
    ecmascriptTotal: ecmascriptRows.length,
    webSupported: webRows.filter((r) => r.decision === 'supported' && r.inBake).length,
    webPlanned: webRows.filter((r) => r.decision === 'planned').length,
    webWontfix: webRows.filter((r) => r.decision === 'wontfix').length,
    webUnclassified: webRows.filter((r) => r.decision === 'unclassified').length,
    webTotal: webRows.length,
    memberSupported: memberRows.filter((r) => r.decision === 'supported' && r.inBake).length,
    memberPlanned: memberRows.filter((r) => r.decision === 'planned').length,
    memberTotal: memberRows.length,
    driftCount: drifts.length,
  };

  return {
    format: 1,
    generatedAt,
    rnMeta: rn
      ? {
          rnVersion: rn.rnVersion,
          platform: rn.platform,
          capturedAt: rn.capturedAt,
          hermesVersion: rn.afterMount.hermesVersion,
        }
      : null,
    bakeMeta: {
      platform: bake.platform,
      capturedAt: bake.capturedAt,
      hermesVersion: bake.full.hermesVersion,
    },
    summary,
    rnClassified,
    bakeClassified,
    ecmascriptRows,
    webRows,
    memberRows,
    surfaceAudit: {
      auditedApiCount: surfaceResult.apis.length,
      untrackedMissingCount: surfaceResult.drifts.filter((d) => d.id === 'untracked-missing-api-member').length,
      unsupportedNowLiveCount: surfaceResult.drifts.filter((d) => d.id === 'unsupported-member-now-live').length,
      apis: surfaceResult.apis,
    },
    drifts,
    compileTimeRewrites: [
      {
        api: 'document.visibilityState / hidden / addEventListener("visibilitychange" | "pointerdown")',
        backing: 'globalThis.__bakeDocument',
        note: 'Rewritten at build time by bake build (visibility.js, document-pointer.js)',
      },
      {
        api: 'document.activeElement',
        backing: 'globalThis.__bakeActiveElement',
        note: 'Rewritten at build time by bake build (element-api.js)',
      },
      {
        api: 'document.documentElement / document.body',
        backing: 'globalThis.__bakePageHtml / globalThis.__bakePageBody',
        note: 'Rewritten at build time by bake build (page-elements.js)',
      },
    ],
  };
}

export function detectDrifts(opts: {
  ecmascriptRows: GlobalAuditRow[];
  webRows: GlobalAuditRow[];
  memberRows: MemberAuditRow[];
  bake: BakeLatestDump;
  nativeSupport: NativeSupportGlobalsSpec;
  surfaceDrifts?: DriftIssue[];
}): DriftIssue[] {
  const { ecmascriptRows, webRows, memberRows, bake, nativeSupport, surfaceDrifts } = opts;
  const drifts: DriftIssue[] = [];
  const bakeFullSet = new Set(bake.full.ownNames);

  // 1. Declared console methods missing at runtime
  for (const m of memberRows) {
    if (m.object === 'console' && m.inNativeSupport === 'allowed' && !m.inBake) {
      drifts.push({
        id: 'declared-console-missing-at-runtime',
        target: `console.${m.member}`,
        message: `native-support.json declares console.${m.member}, but live BakeNative console does not define it.`,
      });
    }
  }

  // 2. Declared allowed globals missing in full BakeNative runtime
  const allowed = new Set<string>([
    ...nativeSupport.hermes,
    ...nativeSupport.runtime,
    ...Object.values(nativeSupport.bundles).flat(),
    'Intl',
  ]);
  for (const name of [...allowed].sort()) {
    if (!bakeFullSet.has(name)) {
      drifts.push({
        id: 'declared-global-missing-at-runtime',
        target: name,
        message: `native-support.json allows ${name}, but live BakeNative full runtime does not define it.`,
      });
    }
  }

  // 3. Standard ECMAScript built-ins present in Hermes but listed under hermesInternal (excluding intentional `eval`)
  for (const r of ecmascriptRows) {
    if (r.name !== 'eval' && r.inBake && r.inNativeSupport === 'hermesInternal') {
      drifts.push({
        id: 'ecmascript-classified-as-internal',
        target: r.name,
        message: `${r.name} is a standard ECMAScript built-in present in Hermes, but native-support.json lists it under hermesInternal.`,
      });
    }
  }

  // 4. Unsupported globals leaking into runtime
  for (const r of webRows) {
    if (r.inBake && r.inNativeSupport === 'unsupported') {
      drifts.push({
        id: 'unsupported-global-leaked-at-runtime',
        target: r.name,
        message: `native-support.json marks ${r.name} as unsupported, but live BakeNative (${r.bakeLayer}) defines it on globalThis.`,
      });
    }
  }

  // 5. Decisions marked `supported` that are missing at runtime, or `planned` already live
  for (const r of [...ecmascriptRows, ...webRows]) {
    if (r.decision === 'supported' && !r.inBake) {
      drifts.push({
        id: 'supported-decision-missing-at-runtime',
        target: r.name,
        message: `decisions.json marks ${r.name} as supported, but it is absent from live BakeNative runtime.`,
      });
    }
    if (r.readyToGraduate) {
      drifts.push({
        id: 'planned-already-live',
        target: r.name,
        message: `${r.name} is now present in live BakeNative (${r.bakeLayer}) — ready to promote from planned to supported in decisions.json.`,
      });
    }
  }

  for (const m of memberRows) {
    if (m.readyToGraduate) {
      drifts.push({
        id: 'planned-already-live',
        target: `${m.object}.${m.member}`,
        message: `${m.object}.${m.member} is now present in live BakeNative — ready to promote from planned to supported in decisions.json.`,
      });
    }
  }

  // 6. Custom BakeNative globals missing explicit provider / spec-coverage metadata
  for (const r of [...ecmascriptRows, ...webRows]) {
    if (r.inBake && r.bakeLayer !== 'canvas-only' && r.specCoverage === 'unverified') {
      drifts.push({
        id: 'custom-global-missing-spec-metadata',
        target: r.name,
        message: `${r.name} is live in BakeNative (${r.bakeLayer}) but missing provider/specCoverage metadata in tools/globals-audit/implementations.ts.`,
      });
    }
  }

  // 7. Member-level API surface drifts (missing untracked standard members or unsupported members now live)
  const resolvedSurfaceDrifts = surfaceDrifts ?? auditApiSurfaces(bake.full, nativeSupport).drifts;
  drifts.push(...resolvedSurfaceDrifts);

  return drifts;
}
