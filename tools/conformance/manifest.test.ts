import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { BAKE_IMPLEMENTATIONS } from '../globals-audit/implementations.ts';
import {
  type ConformanceTestResult,
  evaluateConformance,
  formatConformanceReport,
  parseXfailManifest,
  summarizeByApi,
  type XfailEntry,
} from './manifest.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('evaluateConformance', () => {
  const sampleImpls = {
    DOMException: { specCoverage: 'full' as const },
    Event: { specCoverage: 'full' as const },
    Blob: { specCoverage: 'partial' as const },
    URL: { specCoverage: 'partial' as const },
  };

  test('happy path: passes when all full APIs pass and all xfails fail as expected', () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'Event', suite: 'events', test: 'phases', passed: true },
      { api: 'Blob', suite: 'files', test: 'slice', passed: true },
      {
        api: 'Blob',
        suite: 'files',
        test: 'Blob.prototype.stream returns ReadableStream',
        passed: false,
        error: 'not supported',
      },
      { api: 'URL', suite: 'url', test: 'WPT urltestdata', passed: true },
    ];
    const xfails: XfailEntry[] = [
      {
        api: 'Blob',
        suite: 'files',
        test: 'Blob.prototype.stream returns ReadableStream',
        reason: 'No ReadableStream',
      },
    ];

    const audit = evaluateConformance(results, xfails, sampleImpls);
    expect(audit.ok).toBe(true);
    expect(audit.total).toBe(5);
    expect(audit.passed).toBe(4);
    expect(audit.expectedFailures).toBe(1);
    expect(audit.unexpectedFailures).toEqual([]);
    expect(audit.staleXfails).toEqual([]);
    expect(audit.missingXfailTests).toEqual([]);
    expect(audit.fullSpecViolations).toEqual([]);
  });

  test('failure mode 1: catches unexpected failures not listed in xfail', () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'Event', suite: 'events', test: 'phases', passed: true },
      { api: 'URL', suite: 'url', test: 'IDNA', passed: false, error: 'mismatch' },
    ];

    const audit = evaluateConformance(results, [], sampleImpls);
    expect(audit.ok).toBe(false);
    expect(audit.unexpectedFailures).toHaveLength(1);
    expect(audit.unexpectedFailures[0]).toMatchObject({
      api: 'URL',
      suite: 'url',
      test: 'IDNA',
      error: 'mismatch',
    });
    expect(audit.staleXfails).toEqual([]);
    expect(audit.missingXfailTests).toEqual([]);
    expect(audit.fullSpecViolations).toEqual([]);
  });

  test('failure mode 2: catches stale xfail when a previously failing test now passes', () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'Event', suite: 'events', test: 'phases', passed: true },
      {
        api: 'Blob',
        suite: 'files',
        test: 'Blob.prototype.stream returns ReadableStream',
        passed: true,
      },
    ];
    const xfails: XfailEntry[] = [
      {
        api: 'Blob',
        suite: 'files',
        test: 'Blob.prototype.stream returns ReadableStream',
        reason: 'Old gap',
      },
    ];

    const audit = evaluateConformance(results, xfails, sampleImpls);
    expect(audit.ok).toBe(false);
    expect(audit.staleXfails).toEqual(xfails);
    expect(audit.expectedFailures).toBe(0);
    expect(audit.unexpectedFailures).toEqual([]);
    expect(audit.missingXfailTests).toEqual([]);
  });

  test('failure mode 3: catches missing xfail when an xfail test was never executed', () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'Event', suite: 'events', test: 'phases', passed: true },
    ];
    const xfails: XfailEntry[] = [
      {
        api: 'URL',
        suite: 'url',
        test: 'URL.createObjectURL',
        reason: 'Test was deleted or renamed',
      },
    ];

    const audit = evaluateConformance(results, xfails, sampleImpls);
    expect(audit.ok).toBe(false);
    expect(audit.missingXfailTests).toEqual(xfails);
    expect(audit.staleXfails).toEqual([]);
    expect(audit.unexpectedFailures).toEqual([]);
  });

  test("failure mode 4a: mechanical specCoverage: 'full' gate rejects full API with 0 passing tests", () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      // Event has no tests at all
    ];

    const audit = evaluateConformance(results, [], sampleImpls);
    expect(audit.ok).toBe(false);
    expect(audit.fullSpecViolations).toEqual([
      {
        api: 'Event',
        reason: "marked specCoverage: 'full' but has 0 passing live conformance tests",
      },
    ]);
  });

  test("failure mode 4b: mechanical specCoverage: 'full' gate rejects full API with any xfail entry", () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'Event', suite: 'events', test: 'phases', passed: true },
      { api: 'Event', suite: 'events', test: 'edge-case', passed: false, error: 'bug' },
    ];
    const xfails: XfailEntry[] = [
      { api: 'Event', suite: 'events', test: 'edge-case', reason: 'trying to hide failure on full API' },
    ];

    const audit = evaluateConformance(results, xfails, sampleImpls);
    expect(audit.ok).toBe(false);
    expect(audit.fullSpecViolations).toEqual([
      {
        api: 'Event',
        reason: "marked specCoverage: 'full' but has 1 xfail entry(s) in xfail.json",
      },
      {
        api: 'Event',
        reason: "marked specCoverage: 'full' but has 1 failing conformance test(s)",
      },
    ]);
  });

  test("failure mode 4c: mechanical specCoverage: 'full' gate rejects full API with any failing test", () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'DOMException', suite: 'dom-exception', test: 'brand check', passed: false, error: 'failed' },
      { api: 'Event', suite: 'events', test: 'phases', passed: true },
    ];

    const audit = evaluateConformance(results, [], sampleImpls);
    expect(audit.ok).toBe(false);
    expect(audit.unexpectedFailures).toHaveLength(1);
    expect(audit.fullSpecViolations).toEqual([
      {
        api: 'DOMException',
        reason: "marked specCoverage: 'full' but has 1 failing conformance test(s)",
      },
    ]);
  });

  test('summarizeByApi and formatConformanceReport render clear tables and diagnostics', () => {
    const results: ConformanceTestResult[] = [
      { api: 'DOMException', suite: 'dom-exception', test: 'codes', passed: true },
      { api: 'Blob', suite: 'files', test: 'slice', passed: true },
      { api: 'Blob', suite: 'files', test: 'stream', passed: false, error: 'unsupported' },
    ];
    const xfails: XfailEntry[] = [{ api: 'Blob', suite: 'files', test: 'stream', reason: 'no stream' }];
    const rows = summarizeByApi(results, xfails, sampleImpls);
    expect(rows).toEqual([
      { api: 'Blob', total: 2, passed: 1, expectedFailures: 1, unexpectedFailures: 0, specCoverage: 'partial' },
      { api: 'DOMException', total: 1, passed: 1, expectedFailures: 0, unexpectedFailures: 0, specCoverage: 'full' },
    ]);

    const audit = evaluateConformance(results, xfails, sampleImpls);
    const report = formatConformanceReport(audit, results, xfails, sampleImpls);
    expect(report).toContain('DOMException');
    expect(report).toContain('PASS (xfail)');
    expect(report).toContain("Mechanical specCoverage: 'full' violations:");
    expect(report).toContain('Event');
  });
});

describe('parseXfailManifest & live repo xfail.json validation', () => {
  test('rejects invalid manifest shapes and duplicate entries', () => {
    expect(() => parseXfailManifest(null)).toThrow(TypeError);
    expect(() => parseXfailManifest({ format: 2, entries: [] })).toThrow(TypeError);
    expect(() => parseXfailManifest({ format: 1, entries: 'nope' })).toThrow(TypeError);
    expect(() => parseXfailManifest({ format: 1, entries: [{ api: '', suite: 's', test: 't', reason: 'r' }] })).toThrow(
      TypeError,
    );
    expect(() =>
      parseXfailManifest({
        format: 1,
        entries: [
          { api: 'Blob', suite: 'files', test: 't', reason: 'r1' },
          { api: 'Blob', suite: 'files', test: 't', reason: 'r2' },
        ],
      }),
    ).toThrow(TypeError);
  });

  test('real tests/conformance/xfail.json is valid and contains zero entries for specCoverage: full APIs', () => {
    const raw = JSON.parse(readFileSync(resolve(repoRoot, 'tests/conformance/xfail.json'), 'utf8'));
    const manifest = parseXfailManifest(raw);
    expect(manifest.format).toBe(1);
    expect(manifest.entries.length).toBeGreaterThan(0);

    const fullApis = new Set(
      Object.entries(BAKE_IMPLEMENTATIONS)
        .filter(([, meta]) => meta.specCoverage === 'full')
        .map(([api]) => api),
    );
    expect(fullApis.size).toBeGreaterThan(0);

    for (const entry of manifest.entries) {
      expect(fullApis.has(entry.api)).toBe(false);
      expect(BAKE_IMPLEMENTATIONS[entry.api]).toBeDefined();
    }
  });
});
