import type { ApiSurfaceAuditRow, DriftIssue, NativeSupportGlobalsSpec, RuntimeSnapshot } from './types.ts';

/** Singleton Web API global objects audited at the member level. */
export const AUDITED_SURFACE_SINGLETONS = ['console', 'performance', 'crypto', 'visualViewport'] as const;

/** Custom Web API constructors audited for both static and prototype members. */
export const AUDITED_SURFACE_CONSTRUCTORS = [
  'DOMException',
  'Event',
  'CustomEvent',
  'EventTarget',
  'AbortController',
  'AbortSignal',
  'Headers',
  'Request',
  'Response',
  'Blob',
  'File',
  'FormData',
  'FileReader',
  'URL',
  'URLSearchParams',
  'WebSocket',
  'Performance',
  'PerformanceEntry',
  'PerformanceMark',
  'PerformanceMeasure',
  'PerformanceObserver',
  'PerformanceObserverEntryList',
] as const;

/** All custom Web APIs (singletons + constructors) covered by member-level surface auditing. */
export const AUDITED_SURFACE_APIS = [...AUDITED_SURFACE_SINGLETONS, ...AUDITED_SURFACE_CONSTRUCTORS] as const;

export type AuditedSurfaceApi = (typeof AUDITED_SURFACE_APIS)[number];

export interface ApiSurfaceSpec {
  kind: 'singleton' | 'constructor';
  /** For singletons: exposed `<api>.<member>` names. For constructors: static `<api>.<member>` names. */
  staticMembers: string[];
  /** For singletons: empty `[]`. For constructors: `<api>.prototype.<member>` names. */
  protoMembers: string[];
}

export interface UnsupportedPrototypeSpec {
  why: string;
  instead: string;
  /**
   * True when the member exists on the prototype strictly as a fail-closed stub that
   * unconditionally throws `E_UNSUPPORTED` (e.g. `Blob.prototype.stream`) rather than
   * being omitted from the prototype.
   */
  runtimeStub?: boolean;
}

/**
 * Explicit, auditable registry of Node.js / V8 / undici non-standard extensions stripped
 * from the live Node `globalThis` reference surface so surface comparisons stay anchored
 * to WHATWG / W3C WebIDL standards.
 */
export const NODE_NON_STANDARD_MEMBERS: Readonly<Record<string, string>> = {
  // Node.js Console extensions (not in WHATWG Console Living Standard)
  'console.Console': 'Node.js Console constructor class (node:console extension)',
  'console.context': 'V8/Node.js inspector console context helper',
  'console.profile': 'Non-standard DevTools CPU profiler hook',
  'console.profileEnd': 'Non-standard DevTools CPU profiler hook',
  // Node.js perf_hooks extensions on performance / Performance.prototype
  'performance.nodeTiming': 'Node.js perf_hooks process timing extension',
  'performance.timerify': 'Node.js perf_hooks function wrapper extension',
  'performance.eventLoopUtilization': 'Node.js perf_hooks event loop utilization metric',
  'performance.markResourceTiming': 'Node.js perf_hooks internal resource timing helper',
  'Performance.prototype.nodeTiming': 'Node.js perf_hooks process timing extension',
  'Performance.prototype.timerify': 'Node.js perf_hooks function wrapper extension',
  'Performance.prototype.eventLoopUtilization': 'Node.js perf_hooks event loop utilization metric',
  'Performance.prototype.markResourceTiming': 'Node.js perf_hooks internal resource timing helper',
  // Node.js node:crypto extensions (defensive exclusions across Node versions)
  'crypto.webcrypto': 'Node.js node:crypto webcrypto namespace alias',
  'crypto.createHash': 'Node.js node:crypto extension',
  'crypto.createHmac': 'Node.js node:crypto extension',
  'crypto.createCipheriv': 'Node.js node:crypto extension',
  'crypto.createDecipheriv': 'Node.js node:crypto extension',
  'crypto.createSign': 'Node.js node:crypto extension',
  'crypto.createVerify': 'Node.js node:crypto extension',
  'crypto.randomBytes': 'Node.js node:crypto extension',
  'crypto.randomFillSync': 'Node.js node:crypto extension',
  'crypto.randomInt': 'Node.js node:crypto extension',
  'crypto.pbkdf2': 'Node.js node:crypto extension',
  'crypto.pbkdf2Sync': 'Node.js node:crypto extension',
  'crypto.scrypt': 'Node.js node:crypto extension',
  'crypto.scryptSync': 'Node.js node:crypto extension',
  'crypto.timingSafeEqual': 'Node.js node:crypto extension',
  // Node.js Event / undici Request prototype deviations from WHATWG WebIDL
  'Event.prototype.isTrusted':
    'WHATWG DOM specifies isTrusted as [LegacyUnforgeable] own instance accessor (as BakeNative defines), not on Event.prototype',
  'CustomEvent.prototype.isTrusted':
    'Inherited from Node.js Event.prototype.isTrusted; WHATWG DOM specifies [LegacyUnforgeable] own instance accessor',
  'Request.prototype.attribute': 'Node.js/undici non-standard undefined property not in WHATWG Fetch Request WebIDL',
  'Blob.prototype.textStream': 'Node.js/undici extension not in W3C File API Blob WebIDL',
  'File.prototype.textStream': 'Inherited from Node.js/undici Blob.prototype.textStream; not in W3C File API WebIDL',
};

/**
 * Curated W3C WebIDL member sets for browser APIs that do not exist on Node.js `globalThis`.
 */
export const CURATED_BROWSER_SURFACES: Readonly<Record<'visualViewport' | 'FileReader', ApiSurfaceSpec>> = {
  // W3C CSSOM View Module: VisualViewport extends EventTarget
  visualViewport: {
    kind: 'singleton',
    staticMembers: [
      'addEventListener',
      'dispatchEvent',
      'height',
      'offsetLeft',
      'offsetTop',
      'onresize',
      'onscroll',
      'pageLeft',
      'pageTop',
      'removeEventListener',
      'scale',
      'width',
    ],
    protoMembers: [],
  },
  // W3C File API: FileReader extends EventTarget
  FileReader: {
    kind: 'constructor',
    staticMembers: ['DONE', 'EMPTY', 'LOADING'],
    protoMembers: [
      'DONE',
      'EMPTY',
      'LOADING',
      'abort',
      'addEventListener',
      'dispatchEvent',
      'error',
      'onabort',
      'onerror',
      'onload',
      'onloadend',
      'onloadstart',
      'onprogress',
      'readAsArrayBuffer',
      'readAsBinaryString',
      'readAsDataURL',
      'readAsText',
      'readyState',
      'removeEventListener',
      'result',
    ],
  },
};

/**
 * Explicit documented registry of standard prototype/instance members intentionally not
 * implemented (or stubbed to fail closed with E_UNSUPPORTED) in BakeNative.
 *
 * Members that ARE implemented (such as `Headers.prototype.getSetCookie` and
 * `Response.prototype.bytes`) must NEVER appear here; any non-stub entry that becomes
 * live triggers `unsupported-member-now-live`.
 */
export const KNOWN_PROTOTYPE_UNSUPPORTED: Readonly<Record<string, UnsupportedPrototypeSpec>> = {
  'Blob.prototype.stream': {
    why: 'native Blob does not implement WHATWG ReadableStream (Blob.prototype.stream() throws E_UNSUPPORTED)',
    instead: 'await blob.bytes(), await blob.arrayBuffer(), or await blob.text()',
    runtimeStub: true,
  },
  'File.prototype.stream': {
    why: 'native File does not implement WHATWG ReadableStream (inherited File.prototype.stream() throws E_UNSUPPORTED)',
    instead: 'await file.bytes(), await file.arrayBuffer(), or await file.text()',
    runtimeStub: true,
  },
  'Request.prototype.duplex': {
    why: 'native Request uses buffered bodies and does not support streaming ReadableStream duplex modes',
    instead: 'pass a buffered BodyInit (string, Uint8Array, Blob, FormData, or URLSearchParams)',
  },
  'Request.prototype.isHistoryNavigation': {
    why: 'native targets have no browser session history navigation',
    instead: 'track navigation state in your router or component state',
  },
  'Request.prototype.isReloadNavigation': {
    why: 'native targets have no browser page reload navigation',
    instead: 'track reload/refresh state in your component',
  },
};

const FN_NOISE = new Set(['length', 'name', 'prototype', 'arguments', 'caller', 'constructor']);
const SINGLETON_SET = new Set<string>(AUDITED_SURFACE_SINGLETONS);

function isPublicMemberName(name: string): boolean {
  return name !== 'constructor' && !name.startsWith('_');
}

function collectChainPropertyNames(start: unknown, stopProto: object | null, exclude: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  let cur: unknown = start;
  while (
    cur &&
    (typeof cur === 'object' || typeof cur === 'function') &&
    cur !== stopProto &&
    cur !== Object.prototype
  ) {
    for (const key of Object.getOwnPropertyNames(cur)) {
      if (!exclude.has(key) && isPublicMemberName(key)) {
        seen.add(key);
      }
    }
    cur = Object.getPrototypeOf(cur);
  }
  return [...seen].sort();
}

/**
 * Captures the standard Web/WHATWG static and prototype member surface for every API in
 * `AUDITED_SURFACE_APIS` by introspecting `hostGlobal` (defaults to live Node `globalThis`),
 * merging curated W3C WebIDL specs for browser APIs absent in Node (`visualViewport`, `FileReader`),
 * and stripping explicitly documented `NODE_NON_STANDARD_MEMBERS`.
 */
export function collectReferenceSurface(
  hostGlobal: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): Record<string, ApiSurfaceSpec> {
  const result: Record<string, ApiSurfaceSpec> = {};

  for (const api of AUDITED_SURFACE_APIS) {
    if (api in CURATED_BROWSER_SURFACES && hostGlobal[api] === undefined) {
      const curated = CURATED_BROWSER_SURFACES[api as keyof typeof CURATED_BROWSER_SURFACES];
      result[api] = {
        kind: curated.kind,
        staticMembers: [...curated.staticMembers].sort(),
        protoMembers: [...curated.protoMembers].sort(),
      };
      continue;
    }

    const val = hostGlobal[api];
    if (SINGLETON_SET.has(api)) {
      if (!val || typeof val !== 'object') {
        if (api in CURATED_BROWSER_SURFACES) {
          const curated = CURATED_BROWSER_SURFACES[api as keyof typeof CURATED_BROWSER_SURFACES];
          result[api] = {
            kind: 'singleton',
            staticMembers: [...curated.staticMembers].sort(),
            protoMembers: [],
          };
        }
        continue;
      }
      const combined = new Set<string>();
      for (const k of Object.getOwnPropertyNames(val)) {
        if (isPublicMemberName(k)) combined.add(k);
      }
      for (const k of collectChainPropertyNames(
        Object.getPrototypeOf(val),
        Object.prototype,
        new Set(['constructor']),
      )) {
        combined.add(k);
      }
      const filtered = [...combined].filter((m) => !Object.hasOwn(NODE_NON_STANDARD_MEMBERS, `${api}.${m}`)).sort();
      result[api] = {
        kind: 'singleton',
        staticMembers: filtered,
        protoMembers: [],
      };
      continue;
    }

    if (typeof val !== 'function') {
      if (api in CURATED_BROWSER_SURFACES) {
        const curated = CURATED_BROWSER_SURFACES[api as keyof typeof CURATED_BROWSER_SURFACES];
        result[api] = {
          kind: 'constructor',
          staticMembers: [...curated.staticMembers].sort(),
          protoMembers: [...curated.protoMembers].sort(),
        };
      }
      continue;
    }

    const rawStatic = collectChainPropertyNames(val, Function.prototype, FN_NOISE);
    const protoObj = (val as { prototype?: unknown }).prototype;
    const rawProto =
      protoObj && typeof protoObj === 'object'
        ? collectChainPropertyNames(protoObj, Object.prototype, new Set(['constructor']))
        : [];

    result[api] = {
      kind: 'constructor',
      staticMembers: rawStatic.filter((m) => !Object.hasOwn(NODE_NON_STANDARD_MEMBERS, `${api}.${m}`)),
      protoMembers: rawProto.filter((m) => !Object.hasOwn(NODE_NON_STANDARD_MEMBERS, `${api}.prototype.${m}`)),
    };
  }

  return result;
}

function isTrackedUnsupportedStatic(target: string, nativeSupport: NativeSupportGlobalsSpec): boolean {
  return Boolean(nativeSupport.memberUnsupported?.[target] || nativeSupport.unsupported?.[target]);
}

function isTrackedUnsupportedProto(target: string, nativeSupport: NativeSupportGlobalsSpec): boolean {
  return Boolean(
    KNOWN_PROTOTYPE_UNSUPPORTED[target] ||
    nativeSupport.memberUnsupported?.[target] ||
    nativeSupport.unsupported?.[target],
  );
}

/**
 * Audits live BakeNative API member surfaces (`bakeFull.entries[api].subKeys`) against the
 * WHATWG/W3C reference surface (`collectReferenceSurface()` by default).
 *
 * - Gracefully skips APIs whose `subKeys` is `null` or missing (preserving compatibility with
 *   older snapshots and minimal test fixtures).
 * - Emits `untracked-missing-api-member` when a standard static/singleton or prototype member
 *   is missing from BakeNative without being accounted for in `native-support.json` or
 *   `KNOWN_PROTOTYPE_UNSUPPORTED`.
 * - Emits `unsupported-member-now-live` when a member declared unsupported (excluding explicit
 *   `runtimeStub: true` stubs) is actually present on live BakeNative.
 */
export function auditApiSurfaces(
  bakeFull: RuntimeSnapshot,
  nativeSupport: NativeSupportGlobalsSpec,
  referenceSurface: Record<string, ApiSurfaceSpec> = collectReferenceSurface(),
): { apis: ApiSurfaceAuditRow[]; drifts: DriftIssue[] } {
  const apis: ApiSurfaceAuditRow[] = [];
  const drifts: DriftIssue[] = [];

  for (const api of AUDITED_SURFACE_APIS) {
    const entry = bakeFull.entries[api];
    if (!entry?.subKeys) continue;
    const ref = referenceSurface[api];
    if (!ref) continue;

    const liveStatic =
      ref.kind === 'singleton'
        ? new Set([...entry.subKeys.own, ...entry.subKeys.proto].filter(isPublicMemberName))
        : new Set(entry.subKeys.own.filter(isPublicMemberName));
    const liveProto =
      ref.kind === 'constructor' ? new Set(entry.subKeys.proto.filter(isPublicMemberName)) : new Set<string>();

    const trackedUnsupported: string[] = [];
    const missingUntracked: string[] = [];
    const expectedStaticSet = new Set(ref.staticMembers);
    const expectedProtoSet = new Set(ref.protoMembers);

    let presentStaticCount = 0;
    for (const member of ref.staticMembers) {
      const target = `${api}.${member}`;
      if (liveStatic.has(member)) {
        presentStaticCount++;
      } else if (isTrackedUnsupportedStatic(target, nativeSupport)) {
        trackedUnsupported.push(target);
      } else {
        missingUntracked.push(target);
        drifts.push({
          id: 'untracked-missing-api-member',
          target,
          message: `Standard ${ref.kind === 'singleton' ? 'member' : 'static member'} ${target} is missing from live BakeNative and not tracked in native-support.json memberUnsupported/unsupported.`,
        });
      }
    }

    let presentProtoCount = 0;
    for (const member of ref.protoMembers) {
      const target = `${api}.prototype.${member}`;
      const knownSpec = KNOWN_PROTOTYPE_UNSUPPORTED[target];
      if (liveProto.has(member)) {
        if (knownSpec?.runtimeStub) {
          trackedUnsupported.push(target);
        } else {
          presentProtoCount++;
        }
      } else if (isTrackedUnsupportedProto(target, nativeSupport)) {
        trackedUnsupported.push(target);
      } else {
        missingUntracked.push(target);
        drifts.push({
          id: 'untracked-missing-api-member',
          target,
          message: `Standard prototype member ${target} is missing from live BakeNative and not tracked in KNOWN_PROTOTYPE_UNSUPPORTED.`,
        });
      }
    }

    // Check whether any member declared unsupported is now actually live
    const staticPrefix = `${api}.`;
    const protoPrefix = `${api}.prototype.`;
    const seenNowLive = new Set<string>();

    const checkUnsupportedMap = (map: Record<string, unknown> | undefined) => {
      if (!map) return;
      for (const key of Object.keys(map)) {
        if (seenNowLive.has(key)) continue;
        if (key.startsWith(protoPrefix)) {
          const member = key.slice(protoPrefix.length);
          if (member && liveProto.has(member)) {
            seenNowLive.add(key);
            drifts.push({
              id: 'unsupported-member-now-live',
              target: key,
              message: `${key} is marked unsupported in native-support.json, but is now present on live BakeNative.`,
            });
          }
        } else if (key.startsWith(staticPrefix)) {
          const member = key.slice(staticPrefix.length);
          if (member && !member.includes('.') && liveStatic.has(member)) {
            seenNowLive.add(key);
            drifts.push({
              id: 'unsupported-member-now-live',
              target: key,
              message: `${key} is marked unsupported in native-support.json, but is now present on live BakeNative.`,
            });
          }
        }
      }
    };

    checkUnsupportedMap(nativeSupport.memberUnsupported);
    checkUnsupportedMap(nativeSupport.unsupported);

    for (const [key, spec] of Object.entries(KNOWN_PROTOTYPE_UNSUPPORTED)) {
      if (spec.runtimeStub || seenNowLive.has(key)) continue;
      if (key.startsWith(protoPrefix)) {
        const member = key.slice(protoPrefix.length);
        if (member && liveProto.has(member)) {
          seenNowLive.add(key);
          drifts.push({
            id: 'unsupported-member-now-live',
            target: key,
            message: `${key} is listed in KNOWN_PROTOTYPE_UNSUPPORTED, but is now present on live BakeNative.`,
          });
        }
      }
    }

    const extraLive: string[] = [];
    for (const member of [...liveStatic].sort()) {
      if (!expectedStaticSet.has(member)) extraLive.push(`${api}.${member}`);
    }
    for (const member of [...liveProto].sort()) {
      if (!expectedProtoSet.has(member)) extraLive.push(`${api}.prototype.${member}`);
    }

    apis.push({
      api,
      kind: ref.kind,
      expectedStaticCount: ref.staticMembers.length,
      presentStaticCount,
      expectedProtoCount: ref.protoMembers.length,
      presentProtoCount,
      trackedUnsupported: trackedUnsupported.sort(),
      missingUntracked: missingUntracked.sort(),
      extraLive,
    });
  }

  return { apis, drifts };
}
