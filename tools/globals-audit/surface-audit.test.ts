import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { installVisualViewport } from '../../packages/core/src/visual-viewport.js';
import { installWebConsole } from '../../packages/core/src/web-console.js';
import { installWebCrypto } from '../../packages/core/src/web-crypto.js';
import { installWebEvents } from '../../packages/core/src/web-events.js';
import { installWebFetch } from '../../packages/core/src/web-fetch.js';
import { installWebPerformance } from '../../packages/core/src/web-performance.js';
import { installWebSocket } from '../../packages/core/src/web-socket.js';
import { buildInspectGlobalFnSource } from './probe-script.ts';
import {
  AUDITED_SURFACE_APIS,
  auditApiSurfaces,
  collectReferenceSurface,
  KNOWN_PROTOTYPE_UNSUPPORTED,
  NODE_NON_STANDARD_MEMBERS,
  type ApiSurfaceSpec,
} from './surface-audit.ts';
import type { NativeSupportGlobalsSpec, RuntimeSnapshot } from './types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

function makeSnapshot(entriesMap: Record<string, { own: string[]; proto: string[] } | null>): RuntimeSnapshot {
  const names = Object.keys(entriesMap).sort();
  const entries: RuntimeSnapshot['entries'] = {};
  for (const name of names) {
    entries[name] = {
      type: 'function',
      ctor: 'Function',
      enumerable: false,
      writable: true,
      configurable: true,
      accessor: false,
      subKeys: entriesMap[name],
    };
  }
  return {
    label: 'test',
    hermesVersion: null,
    count: names.length,
    ownNames: names,
    ownSymbols: [],
    protoChain: [],
    entries,
  };
}

function makeMinimalSupport(overrides: Partial<NativeSupportGlobalsSpec> = {}): NativeSupportGlobalsSpec {
  return {
    hermes: ['Object'],
    hermesInternal: [],
    console: ['log'],
    runtime: [],
    bundles: {},
    crypto: ['getRandomValues', 'randomUUID'],
    members: {},
    memberUnsupported: {},
    unsupported: {},
    ...overrides,
  };
}

function probeLiveBakeRuntimeInSandbox(): RuntimeSnapshot {
  const g: Record<string, unknown> = {
    __bnViewport: { width: 390, height: 844, scale: 3 },
    console: { log() {}, warn() {}, error() {} },
  };
  installWebEvents(g);
  installWebFetch(g, () => {});
  installWebSocket(g, () => new Uint8Array());
  installWebCrypto(g, (n: number) => new Array(n).fill(0));
  installVisualViewport(g, new Map());
  installWebPerformance(g);
  installWebConsole(g);

  // Run the exact ES5 probe script function against our sandboxed global object
  const fnSource = buildInspectGlobalFnSource().replace('var g = globalThis;', 'var g = __sandboxGlobal;');
  const run = new Function('__sandboxGlobal', `${fnSource}\nreturn __auditInspectGlobal('bake-sandbox');`) as (
    sandbox: Record<string, unknown>,
  ) => RuntimeSnapshot;
  return run(g);
}

describe('surface-audit', () => {
  test('collectReferenceSurface covers all AUDITED_SURFACE_APIS and strips Node-only extensions', () => {
    const surface = collectReferenceSurface();

    for (const api of AUDITED_SURFACE_APIS) {
      expect(surface[api], `missing reference surface for ${api}`).toBeDefined();
    }

    // Curated browser-only W3C WebIDL APIs absent from Node
    expect(surface.visualViewport.kind).toBe('singleton');
    expect(surface.visualViewport.staticMembers).toContain('dispatchEvent');
    expect(surface.visualViewport.staticMembers).toContain('width');
    expect(surface.FileReader.kind).toBe('constructor');
    expect(surface.FileReader.staticMembers).toEqual(['DONE', 'EMPTY', 'LOADING']);
    expect(surface.FileReader.protoMembers).toContain('readAsArrayBuffer');

    // Node non-standard extensions must be stripped and auditable in NODE_NON_STANDARD_MEMBERS
    expect(surface.console.staticMembers).not.toContain('Console');
    expect(surface.console.staticMembers).not.toContain('context');
    expect(surface.performance.staticMembers).not.toContain('nodeTiming');
    expect(surface.performance.staticMembers).not.toContain('timerify');
    expect(surface.performance.staticMembers).not.toContain('eventLoopUtilization');
    expect(surface.performance.staticMembers).not.toContain('markResourceTiming');
    expect(surface.Request.protoMembers).not.toContain('attribute');
    expect(Object.keys(NODE_NON_STANDARD_MEMBERS)).toContain('console.Console');
    expect(Object.keys(NODE_NON_STANDARD_MEMBERS)).toContain('performance.nodeTiming');

    // Standard WebIDL members must be retained
    expect(surface.URL.staticMembers).toContain('createObjectURL');
    expect(surface.URL.staticMembers).toContain('parse');
    expect(surface.Headers.protoMembers).toContain('getSetCookie');
    expect(surface.Response.protoMembers).toContain('bytes');
    expect(surface.PerformanceObserver.staticMembers).toContain('supportedEntryTypes');
    expect(surface.PerformanceObserver.protoMembers).toContain('observe');
  });

  test('KNOWN_PROTOTYPE_UNSUPPORTED excludes implemented members like Headers.getSetCookie and Response.bytes', () => {
    expect(KNOWN_PROTOTYPE_UNSUPPORTED['Headers.prototype.getSetCookie']).toBeUndefined();
    expect(KNOWN_PROTOTYPE_UNSUPPORTED['Response.prototype.bytes']).toBeUndefined();
    expect(KNOWN_PROTOTYPE_UNSUPPORTED['Blob.prototype.stream']).toBeDefined();
    expect(KNOWN_PROTOTYPE_UNSUPPORTED['Request.prototype.duplex']).toBeDefined();
  });

  test('auditApiSurfaces gracefully skips APIs whose subKeys is null (minimal/old fixtures)', () => {
    const snap = makeSnapshot({ URL: null, Blob: null });
    const res = auditApiSurfaces(snap, makeMinimalSupport());
    expect(res.apis).toEqual([]);
    expect(res.drifts).toEqual([]);
  });

  test('auditApiSurfaces emits untracked-missing-api-member for missing static or prototype members', () => {
    const customRef: Record<string, ApiSurfaceSpec> = {
      URL: { kind: 'constructor', staticMembers: ['parse', 'createObjectURL'], protoMembers: ['href', 'origin'] },
      Headers: { kind: 'constructor', staticMembers: [], protoMembers: ['get', 'getSetCookie'] },
    };
    const snap = makeSnapshot({
      URL: { own: ['parse'], proto: ['href'] },
      Headers: { own: [], proto: ['get'] },
    });
    const res = auditApiSurfaces(snap, makeMinimalSupport(), customRef);
    const targets = res.drifts.map((d) => `${d.id}:${d.target}`);
    expect(targets).toContain('untracked-missing-api-member:URL.createObjectURL');
    expect(targets).toContain('untracked-missing-api-member:URL.prototype.origin');
    expect(targets).toContain('untracked-missing-api-member:Headers.prototype.getSetCookie');
  });

  test('auditApiSurfaces suppresses missing drift when accounted for in memberUnsupported, unsupported, or KNOWN_PROTOTYPE_UNSUPPORTED', () => {
    const customRef: Record<string, ApiSurfaceSpec> = {
      URL: { kind: 'constructor', staticMembers: ['parse', 'createObjectURL'], protoMembers: ['href'] },
      crypto: { kind: 'singleton', staticMembers: ['randomUUID', 'subtle'], protoMembers: [] },
      Request: { kind: 'constructor', staticMembers: [], protoMembers: ['url', 'duplex'] },
    };
    const snap = makeSnapshot({
      URL: { own: ['parse'], proto: ['href'] },
      crypto: { own: [], proto: ['randomUUID'] },
      Request: { own: [], proto: ['url'] },
    });
    const support = makeMinimalSupport({
      memberUnsupported: { 'URL.createObjectURL': { why: 'no blob URLs', instead: 'data: URL' } },
      unsupported: { 'crypto.subtle': { why: 'no SubtleCrypto', instead: 'native module' } },
    });

    const res = auditApiSurfaces(snap, support, customRef);
    expect(res.drifts).toEqual([]);
    expect(res.apis.find((a) => a.api === 'URL')?.trackedUnsupported).toEqual(['URL.createObjectURL']);
    expect(res.apis.find((a) => a.api === 'crypto')?.trackedUnsupported).toEqual(['crypto.subtle']);
    expect(res.apis.find((a) => a.api === 'Request')?.trackedUnsupported).toEqual(['Request.prototype.duplex']);
  });

  test('auditApiSurfaces emits unsupported-member-now-live when an unsupported member becomes present', () => {
    const customRef: Record<string, ApiSurfaceSpec> = {
      URL: { kind: 'constructor', staticMembers: ['parse', 'createObjectURL'], protoMembers: ['href'] },
      crypto: { kind: 'singleton', staticMembers: ['randomUUID', 'subtle'], protoMembers: [] },
      Request: { kind: 'constructor', staticMembers: [], protoMembers: ['url', 'duplex'] },
      Blob: { kind: 'constructor', staticMembers: [], protoMembers: ['size', 'stream'] },
    };
    const snap = makeSnapshot({
      URL: { own: ['parse', 'createObjectURL'], proto: ['href'] },
      crypto: { own: [], proto: ['randomUUID', 'subtle'] },
      Request: { own: [], proto: ['url', 'duplex'] },
      // Blob.prototype.stream is a documented runtimeStub: true throwing stub, so it must NOT trigger now-live
      Blob: { own: [], proto: ['size', 'stream'] },
    });
    const support = makeMinimalSupport({
      memberUnsupported: { 'URL.createObjectURL': { why: 'no blob URLs', instead: 'data: URL' } },
      unsupported: { 'crypto.subtle': { why: 'no SubtleCrypto', instead: 'native module' } },
    });

    const res = auditApiSurfaces(snap, support, customRef);
    const targets = res.drifts.map((d) => `${d.id}:${d.target}`).sort();
    expect(targets).toEqual([
      'unsupported-member-now-live:Request.prototype.duplex',
      'unsupported-member-now-live:URL.createObjectURL',
      'unsupported-member-now-live:crypto.subtle',
    ]);
  });

  test('live BakeNative runtime installers match reference surface with zero untracked gaps against native-support.json', () => {
    const nativeSupport = JSON.parse(
      readFileSync(resolve(repoRoot, 'packages/core/src/native-support.json'), 'utf8'),
    ) as { globals: NativeSupportGlobalsSpec };

    const snap = probeLiveBakeRuntimeInSandbox();
    const res = auditApiSurfaces(snap, nativeSupport.globals);

    expect(res.apis.length).toBe(AUDITED_SURFACE_APIS.length);
    expect(res.drifts).toEqual([]);

    const poRow = res.apis.find((a) => a.api === 'PerformanceObserver');
    expect(poRow?.presentStaticCount).toBe(1);
    expect(poRow?.presentProtoCount).toBe(3);

    const vvRow = res.apis.find((a) => a.api === 'visualViewport');
    expect(vvRow?.presentStaticCount).toBe(12);
  });
});
