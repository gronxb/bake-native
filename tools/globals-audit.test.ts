import { describe, expect, test } from 'vitest';
import { buildAuditReport, classifyGlobal, classifyRuntimeSnapshot } from './globals-audit/classify.ts';
import {
  buildSupportListJsonObject,
  formatDesignDocMarkdown,
  formatSupportListMarkdown,
  normalizeDesignDocForCheck,
} from './globals-audit/format.ts';
import {
  buildBakeBareProbeScript,
  buildInspectGlobalFnSource,
  extractDumpFromLog,
  GLOBAL_DUMP_BEGIN,
  GLOBAL_DUMP_END,
  INSPECTED_API_CONSTRUCTORS,
} from './globals-audit/probe-script.ts';
import type {
  BakeLatestDump,
  DecisionsFile,
  NativeSupportGlobalsSpec,
  RnBaselineDump,
  RuntimeSnapshot,
} from './globals-audit/types.ts';
import { lintDoc } from './doc-page.ts';

function makeSnapshot(
  label: string,
  names: string[],
  subKeys: Record<string, { own: string[]; proto: string[] }> = {},
): RuntimeSnapshot {
  const entries: RuntimeSnapshot['entries'] = {};
  for (const name of names) {
    entries[name] = {
      type: 'object',
      ctor: null,
      enumerable: true,
      writable: true,
      configurable: true,
      accessor: false,
      subKeys: subKeys[name] ?? null,
    };
  }
  return {
    label,
    hermesVersion: { 'OSS Release Version': '260318099.0.0', 'Bytecode Version': 100 },
    count: names.length,
    ownNames: [...names].sort(),
    ownSymbols: [],
    protoChain: [],
    entries,
  };
}

const SAMPLE_SUPPORT: NativeSupportGlobalsSpec = {
  hermes: ['Object', 'Array', 'console', 'Intl'],
  hermesInternal: ['HermesInternal', 'eval', 'Float16Array'],
  console: ['log', 'debug', 'info', 'warn', 'error'],
  runtime: ['setTimeout', 'performance', 'native'],
  bundles: {
    webFetch: ['fetch'],
    webCrypto: ['crypto'],
  },
  crypto: ['getRandomValues', 'randomUUID'],
  unsupported: {
    XMLHttpRequest: { why: 'no XHR on native', instead: 'fetch' },
    self: { why: 'no DOM window', instead: 'globalThis' },
  },
};

function makeFixtures(): { rn: RnBaselineDump; bake: BakeLatestDump; decisions: DecisionsFile } {
  const rnSub = {
    console: { own: ['log', 'info', 'warn', 'error', 'debug', 'assert', '_isPolyfilled'], proto: [] },
    performance: { own: ['now'], proto: ['mark', 'rnStartupTiming'] },
    Intl: { own: ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales'], proto: [] },
  };
  const bakeSub = {
    console: { own: ['log', 'info', 'warn', 'error'], proto: [] },
    performance: { own: ['now'], proto: [] },
    Intl: { own: ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales'], proto: [] },
    crypto: { own: [], proto: ['getRandomValues', 'randomUUID'] },
  };

  const rnBefore = makeSnapshot('rn-before', [
    'Object',
    'Array',
    'Intl',
    'eval',
    'HermesInternal',
    'RN$Bridgeless',
    'setTimeout',
  ]);
  const rnAfter = makeSnapshot(
    'rn-after',
    [
      'Object',
      'Array',
      'Intl',
      'eval',
      'HermesInternal',
      'RN$Bridgeless',
      '__fbBatchedBridge',
      'ErrorUtils',
      'setTimeout',
      'fetch',
      'XMLHttpRequest',
      'Event',
      'console',
      'performance',
    ],
    rnSub,
  );

  const bakeBare = makeSnapshot(
    'bake-bare',
    [
      'Object',
      'Array',
      'Intl',
      'eval',
      'Float16Array',
      'HermesInternal',
      'native',
      '__bn',
      'setTimeout',
      'console',
      'performance',
      'crypto',
    ],
    bakeSub,
  );
  const bakeMin = makeSnapshot('bake-min', [...bakeBare.ownNames, '__bakeTimer'], bakeSub);
  const bakeFull = makeSnapshot('bake-full', [...bakeMin.ownNames, 'fetch', 'self'], bakeSub);

  return {
    rn: {
      format: 1,
      runtime: 'react-native',
      rnVersion: '0.88.1',
      platform: 'ios',
      capturedAt: '2026-12-16T00:00:00.000Z',
      before: rnBefore,
      afterSetupEnv: rnAfter,
      afterMount: rnAfter,
    },
    bake: {
      format: 1,
      runtime: 'bakenative',
      platform: 'macos',
      capturedAt: '2026-12-16T00:00:00.000Z',
      bare: bakeBare,
      minimal: bakeMin,
      full: bakeFull,
    },
    decisions: {
      format: 1,
      globals: {
        Event: { status: 'planned', priority: 'p1', note: 'Web SDK event primitive' },
        Float16Array: { status: 'planned', priority: 'p0', note: 'Promote from hermesInternal' },
        structuredClone: { status: 'planned', priority: 'p1', note: 'Reuse bake_clone.cpp' },
      },
      members: {
        console: {
          debug: { status: 'planned', priority: 'p0', note: 'Wire console.debug in bake_jsi.cpp' },
          assert: { status: 'planned', priority: 'p1' },
        },
        performance: {
          mark: { status: 'planned', priority: 'p1' },
        },
      },
    },
  };
}

describe('globals-audit', () => {
  test('classifyGlobal separates ECMAScript, standard Web, Hermes engine, and framework internals', () => {
    expect(classifyGlobal('Promise', 'react-native')).toBe('ecmascript');
    expect(classifyGlobal('Float16Array', 'bakenative')).toBe('ecmascript');
    expect(classifyGlobal('fetch', 'react-native')).toBe('web-standard');
    expect(classifyGlobal('Event', 'react-native')).toBe('web-standard');
    expect(classifyGlobal('HermesInternal', 'react-native')).toBe('engine-internal');
    expect(classifyGlobal('Collator', 'bakenative')).toBe('engine-internal');
    expect(classifyGlobal('RN$Bridgeless', 'react-native')).toBe('framework-internal');
    expect(classifyGlobal('__fbBatchedBridge', 'react-native')).toBe('framework-internal');
    expect(classifyGlobal('ErrorUtils', 'react-native')).toBe('framework-internal');
    expect(classifyGlobal('__bn', 'bakenative')).toBe('framework-internal');
    expect(classifyGlobal('__bakeTimer', 'bakenative')).toBe('framework-internal');
    expect(classifyGlobal('native', 'bakenative')).toBe('framework-internal');
  });

  test('classifyRuntimeSnapshot accounts for every global with zero drops', () => {
    const { rn, bake } = makeFixtures();
    const rnClass = classifyRuntimeSnapshot(rn.afterMount, 'react-native');
    const bakeClass = classifyRuntimeSnapshot(bake.full, 'bakenative');

    expect(
      rnClass.ecmascript.length +
        rnClass.webStandard.length +
        rnClass.engineInternal.length +
        rnClass.frameworkInternal.length,
    ).toBe(rnClass.total);
    expect(
      bakeClass.ecmascript.length +
        bakeClass.webStandard.length +
        bakeClass.engineInternal.length +
        bakeClass.frameworkInternal.length,
    ).toBe(bakeClass.total);
    expect(rnClass.frameworkInternal).toEqual(['ErrorUtils', 'RN$Bridgeless', '__fbBatchedBridge']);
    expect(bakeClass.frameworkInternal).toEqual(['__bakeTimer', '__bn', 'native']);
  });

  test('buildAuditReport detects console.debug, Float16Array, and leaked unsupported globals drifts', () => {
    const { rn, bake, decisions } = makeFixtures();
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: SAMPLE_SUPPORT,
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });

    const driftKeys = report.drifts.map((d) => `${d.id}:${d.target}`);
    expect(driftKeys).toContain('declared-console-missing-at-runtime:console.debug');
    expect(driftKeys).toContain('ecmascript-classified-as-internal:Float16Array');
    expect(driftKeys).toContain('unsupported-global-leaked-at-runtime:self');
    // Float16Array is still hermesInternal in native-support, so it should not falsely claim ready-to-graduate
    expect(driftKeys).not.toContain('planned-already-live:Float16Array');
  });

  test('buildAuditReport flags planned global as ready-to-graduate once live and allowed', () => {
    const { rn, bake, decisions } = makeFixtures();
    bake.full = makeSnapshot(
      'bake-full',
      [...bake.full.ownNames, 'Event'],
      bake.full.entries.console.subKeys
        ? {
            console: bake.full.entries.console.subKeys,
            performance: bake.full.entries.performance.subKeys!,
            Intl: bake.full.entries.Intl.subKeys!,
            crypto: bake.full.entries.crypto.subKeys!,
          }
        : {},
    );
    const supportWithEvent: NativeSupportGlobalsSpec = {
      ...SAMPLE_SUPPORT,
      runtime: [...SAMPLE_SUPPORT.runtime, 'Event'],
    };

    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: supportWithEvent,
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });

    expect(report.drifts.some((d) => d.id === 'planned-already-live' && d.target === 'Event')).toBe(true);
  });

  test('buildSupportListJsonObject outputs clean rn/bakeNative lists stripped of framework internals', () => {
    const { rn, bake, decisions } = makeFixtures();
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: SAMPLE_SUPPORT,
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });
    const json = buildSupportListJsonObject(report);

    expect(json.rn?.webStandard).toEqual(['Event', 'XMLHttpRequest', 'console', 'fetch', 'performance', 'setTimeout']);
    expect(json.bakeNative.webStandard).toEqual(['console', 'crypto', 'fetch', 'performance', 'setTimeout']);
    expect(json.bakeNative.webStandardByLayer.canvasOnly).toEqual(['self']);
    expect(json.comparison.webStandard.both).toEqual(['console', 'fetch', 'performance', 'setTimeout']);
    expect(json.comparison.webStandard.onlyRn).toEqual(['Event', 'XMLHttpRequest']);
    expect(json.comparison.webStandard.onlyBake).toEqual(['crypto']);
    expect(json.comparison.members.console.onlyRn).toEqual(['assert', 'debug']);
    expect(json.checklist.plannedGlobals.map((p) => p.api)).toEqual(['Float16Array', 'Event', 'structuredClone']);
  });

  test('formatDesignDocMarkdown generates a one-page doc that passes tools/doc-page.ts lintDoc and defaults Seen to pending', () => {
    const { rn, bake, decisions } = makeFixtures();
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: SAMPLE_SUPPORT,
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });
    const doc = formatDesignDocMarkdown(report, { date: '2026-12-16' });
    const findings = lintDoc(doc, { kind: 'design' });
    expect(findings).toEqual([]);
    expect(doc).toContain('| ⏳ |');
    expect(doc).not.toContain('| ✅');
    expect(doc).toContain('canvas-only');

    const checklistMd = formatSupportListMarkdown(report);
    expect(checklistMd).toContain('`Event`');
    expect(checklistMd).toContain('`console.debug`');
  });

  test('normalizeDesignDocForCheck ignores Seen stamps while preserving proof expectations', () => {
    const { rn, bake, decisions } = makeFixtures();
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: SAMPLE_SUPPORT,
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });
    const pending = formatDesignDocMarkdown(report, { date: '2026-12-16' });
    const verified = formatDesignDocMarkdown(report, {
      date: '2026-12-16',
      seen: {
        E1: '✅ 2026-12-16',
        E2: '✅ 2026-12-16',
        E3: '✅ 2026-12-16',
        E4: '✅ 2026-12-16',
        E5: '✅ 2026-12-16',
        E6: '✅ 2026-12-16',
      },
    });
    expect(normalizeDesignDocForCheck(pending)).toBe(normalizeDesignDocForCheck(verified));
  });

  test('buildSupportListJsonObject separates Hermes built-ins from BakeNative JSI/JS partial implementations', () => {
    const { rn, bake, decisions } = makeFixtures();
    bake.bare = makeSnapshot('bake-bare', [...bake.bare.ownNames, 'atob'], {
      console: bake.bare.entries.console.subKeys!,
      performance: bake.bare.entries.performance.subKeys!,
      Intl: bake.bare.entries.Intl.subKeys!,
      crypto: bake.bare.entries.crypto.subKeys!,
    });
    bake.minimal = makeSnapshot('bake-min', [...bake.minimal.ownNames, 'atob'], {
      console: bake.minimal.entries.console.subKeys!,
      performance: bake.minimal.entries.performance.subKeys!,
      Intl: bake.minimal.entries.Intl.subKeys!,
      crypto: bake.minimal.entries.crypto.subKeys!,
    });
    bake.full = makeSnapshot('bake-full', [...bake.full.ownNames, 'atob', 'Headers'], {
      console: bake.full.entries.console.subKeys!,
      performance: bake.full.entries.performance.subKeys!,
      Intl: bake.full.entries.Intl.subKeys!,
      crypto: bake.full.entries.crypto.subKeys!,
    });
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: {
        ...SAMPLE_SUPPORT,
        hermes: [...SAMPLE_SUPPORT.hermes, 'atob'],
        bundles: { ...SAMPLE_SUPPORT.bundles, webFetch: [...SAMPLE_SUPPORT.bundles.webFetch, 'Headers'] },
      },
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });
    const json = buildSupportListJsonObject(report);

    expect(json.bakeNative.webStandardByProvider.hermes).toEqual(['atob']);
    expect(json.bakeNative.webStandardByProvider.bakeJsi).toEqual(['crypto', 'setTimeout']);
    expect(json.bakeNative.webStandardByProvider.bakeJsiAndJs).toEqual(['console', 'fetch', 'performance']);
    expect(json.bakeNative.webStandardByProvider.bakeJs).toEqual(['Headers']);
    expect(json.bakeNative.implementations.crypto.provider).toBe('bake-jsi');
    expect(json.bakeNative.implementations.crypto.specCoverage).toBe('partial');
    expect(json.bakeNative.implementations.Intl.provider).toBe('hermes');
    expect(json.bakeNative.implementations.Intl.specCoverage).toBe('partial');
    expect(json.bakeNative.implementations.atob).toBeUndefined();
  });

  test('detectDrifts flags an unregistered custom global with custom-global-missing-spec-metadata', () => {
    const { rn, bake, decisions } = makeFixtures();
    bake.full = makeSnapshot('bake-full', [...bake.full.ownNames, 'CustomWebApi'], {
      console: bake.full.entries.console.subKeys!,
      performance: bake.full.entries.performance.subKeys!,
      Intl: bake.full.entries.Intl.subKeys!,
      crypto: bake.full.entries.crypto.subKeys!,
    });
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: { ...SAMPLE_SUPPORT, runtime: [...SAMPLE_SUPPORT.runtime, 'CustomWebApi'] },
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });

    expect(
      report.drifts.some((d) => d.id === 'custom-global-missing-spec-metadata' && d.target === 'CustomWebApi'),
    ).toBe(true);
  });

  test('probe-script extracts serialized dump payload cleanly from noisy host logs', () => {
    const script = buildBakeBareProbeScript('test-bare');
    expect(script).toContain('__auditInspectGlobal');
    const payload = { ok: true, count: 42 };
    const log = `{"ok":true}\nconsole[0]: ${GLOBAL_DUMP_BEGIN}${JSON.stringify(payload)}${GLOBAL_DUMP_END}\ndone\n`;
    expect(extractDumpFromLog(log)).toEqual(payload);
  });

  test('buildAuditReport classifies flat-key memberUnsupported entries as unsupported (not unlisted)', () => {
    const { rn, bake, decisions } = makeFixtures();
    rn.afterMount.entries.console.subKeys = {
      own: ['log', 'info', 'warn', 'error', 'debug', 'createTask', 'timeStamp'],
      proto: [],
    };
    rn.afterMount.entries.performance.subKeys = {
      own: ['now'],
      proto: ['eventCounts', 'memory'],
    };
    const supportWithUnsupported: NativeSupportGlobalsSpec = {
      ...SAMPLE_SUPPORT,
      memberUnsupported: {
        'console.createTask': { why: 'DevTools hook', instead: 'remove it' },
        'console.timeStamp': { why: 'DevTools hook', instead: 'performance.mark()' },
        'performance.eventCounts': { why: 'no Event Timing', instead: 'performance.mark()' },
        'performance.memory': { why: 'Chromium-only', instead: 'remove it' },
      },
    };
    const report = buildAuditReport({
      rn,
      bake,
      nativeSupport: supportWithUnsupported,
      decisions,
      generatedAt: '2026-12-16T00:00:00.000Z',
    });

    const findMember = (obj: string, mem: string) =>
      report.memberRows.find((m) => m.object === obj && m.member === mem);
    expect(findMember('console', 'createTask')?.inNativeSupport).toBe('unsupported');
    expect(findMember('console', 'timeStamp')?.inNativeSupport).toBe('unsupported');
    expect(findMember('performance', 'eventCounts')?.inNativeSupport).toBe('unsupported');
    expect(findMember('performance', 'memory')?.inNativeSupport).toBe('unsupported');

    const json = buildSupportListJsonObject(report);
    expect(json.surfaceAudit.auditedApiCount).toBeGreaterThan(0);
  });

  test('buildInspectGlobalFnSource captures static and prototype members for INSPECTED_API_CONSTRUCTORS', () => {
    const src = buildInspectGlobalFnSource();
    for (const ctor of INSPECTED_API_CONSTRUCTORS) {
      expect(src).toContain(JSON.stringify(ctor));
    }

    class BaseObs {
      static get supportedEntryTypes() {
        return ['mark'];
      }
      observe() {}
    }
    class PerformanceObserver extends BaseObs {}
    class URL {
      static parse() {}
      get href() {
        return '';
      }
    }
    const sandbox = { PerformanceObserver, URL };
    const run = new Function(
      '__g',
      `${src.replace('var g = globalThis;', 'var g = __g;')}\nreturn __auditInspectGlobal('ctor-test');`,
    ) as (g: unknown) => RuntimeSnapshot;
    const snap = run(sandbox);

    expect(snap.entries.PerformanceObserver.subKeys).toEqual({
      own: ['supportedEntryTypes'],
      proto: ['observe'],
    });
    expect(snap.entries.URL.subKeys).toEqual({
      own: ['parse'],
      proto: ['href'],
    });
  });
});
