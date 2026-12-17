import type { BakeImplementationMeta } from '../globals-audit/types.ts';

export interface ConformanceTestResult {
  api: string;
  suite: string;
  test: string;
  passed: boolean;
  error?: string;
}

export interface XfailEntry {
  api: string;
  suite: string;
  test: string;
  reason: string;
}

export interface XfailManifest {
  $comment?: string;
  format: 1;
  entries: XfailEntry[];
}

export interface FullSpecViolation {
  api: string;
  reason: string;
}

export interface ManifestAuditResult {
  ok: boolean;
  total: number;
  passed: number;
  expectedFailures: number;
  unexpectedFailures: ConformanceTestResult[];
  staleXfails: XfailEntry[];
  missingXfailTests: XfailEntry[];
  fullSpecViolations: FullSpecViolation[];
}

export interface ApiConformanceSummary {
  api: string;
  total: number;
  passed: number;
  expectedFailures: number;
  unexpectedFailures: number;
  specCoverage: string;
}

function makeTestKey(api: string, suite: string, test: string): string {
  return `${api}\0${suite}\0${test}`;
}

/**
 * Validates and parses a raw `xfail.json` object into a typed `XfailManifest`.
 */
export function parseXfailManifest(raw: unknown): XfailManifest {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError('xfail manifest must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 1) {
    throw new TypeError(`Unsupported xfail manifest format: ${String(obj.format)}`);
  }
  if (!Array.isArray(obj.entries)) {
    throw new TypeError('xfail manifest "entries" must be an array');
  }
  const entries: XfailEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < obj.entries.length; i++) {
    const item = obj.entries[i];
    if (!item || typeof item !== 'object') {
      throw new TypeError(`xfail entry #${i} must be an object`);
    }
    const rec = item as Record<string, unknown>;
    for (const field of ['api', 'suite', 'test', 'reason'] as const) {
      if (typeof rec[field] !== 'string' || rec[field].trim() === '') {
        throw new TypeError(`xfail entry #${i} missing non-empty string "${field}"`);
      }
    }
    const entry: XfailEntry = {
      api: rec.api as string,
      suite: rec.suite as string,
      test: rec.test as string,
      reason: rec.reason as string,
    };
    const key = makeTestKey(entry.api, entry.suite, entry.test);
    if (seen.has(key)) {
      throw new TypeError(`Duplicate xfail entry for ${entry.api} / ${entry.suite} / ${entry.test}`);
    }
    seen.add(key);
    entries.push(entry);
  }
  return {
    $comment: typeof obj.$comment === 'string' ? obj.$comment : undefined,
    format: 1,
    entries,
  };
}

/**
 * Pure conformance manifest evaluator and mechanical `specCoverage: 'full'` gate.
 *
 * Rules:
 * 1. Unexpected failure: a failing test not listed in `xfailEntries` -> fails CI.
 * 2. Stale xfail: an `xfailEntries` item whose test now passes -> fails CI (forces removal).
 * 3. Missing xfail: an `xfailEntries` item whose test never ran -> fails CI.
 * 4. Mechanical `specCoverage: 'full'` gate: every API marked `specCoverage: 'full'` in
 *    `implementations` MUST have 0 xfail entries, >= 1 passing test, and 0 failing tests.
 */
export function evaluateConformance(
  results: readonly ConformanceTestResult[],
  xfailEntries: readonly XfailEntry[],
  implementations: Record<string, Pick<BakeImplementationMeta, 'specCoverage'>>,
): ManifestAuditResult {
  const xfailByKey = new Map<string, XfailEntry>();
  for (const entry of xfailEntries) {
    xfailByKey.set(makeTestKey(entry.api, entry.suite, entry.test), entry);
  }

  let passed = 0;
  let expectedFailures = 0;
  const unexpectedFailures: ConformanceTestResult[] = [];
  const executedKeys = new Set<string>();
  const passedKeys = new Set<string>();

  const apiPassCount = new Map<string, number>();
  const apiFailCount = new Map<string, number>();

  for (const r of results) {
    const key = makeTestKey(r.api, r.suite, r.test);
    executedKeys.add(key);

    if (r.passed) {
      passed++;
      passedKeys.add(key);
      apiPassCount.set(r.api, (apiPassCount.get(r.api) ?? 0) + 1);
    } else {
      apiFailCount.set(r.api, (apiFailCount.get(r.api) ?? 0) + 1);
      if (xfailByKey.has(key)) {
        expectedFailures++;
      } else {
        unexpectedFailures.push(r);
      }
    }
  }

  const staleXfails: XfailEntry[] = [];
  const missingXfailTests: XfailEntry[] = [];
  const xfailCountByApi = new Map<string, number>();

  for (const entry of xfailEntries) {
    xfailCountByApi.set(entry.api, (xfailCountByApi.get(entry.api) ?? 0) + 1);
    const key = makeTestKey(entry.api, entry.suite, entry.test);
    if (!executedKeys.has(key)) {
      missingXfailTests.push(entry);
    } else if (passedKeys.has(key)) {
      staleXfails.push(entry);
    }
  }

  const fullSpecViolations: FullSpecViolation[] = [];
  for (const [api, meta] of Object.entries(implementations)) {
    if (meta.specCoverage !== 'full') continue;

    const xfailCount = xfailCountByApi.get(api) ?? 0;
    if (xfailCount > 0) {
      fullSpecViolations.push({
        api,
        reason: `marked specCoverage: 'full' but has ${xfailCount} xfail entry(s) in xfail.json`,
      });
    }

    const passes = apiPassCount.get(api) ?? 0;
    if (passes < 1) {
      fullSpecViolations.push({
        api,
        reason: `marked specCoverage: 'full' but has 0 passing live conformance tests`,
      });
    }

    const fails = apiFailCount.get(api) ?? 0;
    if (fails > 0) {
      fullSpecViolations.push({
        api,
        reason: `marked specCoverage: 'full' but has ${fails} failing conformance test(s)`,
      });
    }
  }

  const ok =
    unexpectedFailures.length === 0 &&
    staleXfails.length === 0 &&
    missingXfailTests.length === 0 &&
    fullSpecViolations.length === 0;

  return {
    ok,
    total: results.length,
    passed,
    expectedFailures,
    unexpectedFailures,
    staleXfails,
    missingXfailTests,
    fullSpecViolations,
  };
}

/**
 * Aggregates per-API pass / xfail / unexpected failure counts alongside `specCoverage`.
 */
export function summarizeByApi(
  results: readonly ConformanceTestResult[],
  xfailEntries: readonly XfailEntry[],
  implementations: Record<string, Pick<BakeImplementationMeta, 'specCoverage'>>,
): ApiConformanceSummary[] {
  const xfailKeys = new Set(xfailEntries.map((e) => makeTestKey(e.api, e.suite, e.test)));
  const map = new Map<string, ApiConformanceSummary>();

  for (const r of results) {
    let row = map.get(r.api);
    if (!row) {
      row = {
        api: r.api,
        total: 0,
        passed: 0,
        expectedFailures: 0,
        unexpectedFailures: 0,
        specCoverage: implementations[r.api]?.specCoverage ?? 'engine',
      };
      map.set(r.api, row);
    }
    row.total++;
    if (r.passed) {
      row.passed++;
    } else if (xfailKeys.has(makeTestKey(r.api, r.suite, r.test))) {
      row.expectedFailures++;
    } else {
      row.unexpectedFailures++;
    }
  }

  return Array.from(map.values()).sort((a, b) => a.api.localeCompare(b.api));
}

/**
 * Formats a crisp plain-text per-API summary table and violation diagnostics.
 */
export function formatConformanceReport(
  audit: ManifestAuditResult,
  results: readonly ConformanceTestResult[],
  xfailEntries: readonly XfailEntry[],
  implementations: Record<string, Pick<BakeImplementationMeta, 'specCoverage'>>,
): string {
  const rows = summarizeByApi(results, xfailEntries, implementations);
  const apiWidth = Math.max(24, ...rows.map((r) => r.api.length));
  const pad = (s: string, n: number) => s.padEnd(n);
  const rpad = (n: number, w: number) => String(n).padStart(w);

  const lines: string[] = [];
  lines.push(
    `${pad('API', apiWidth)}  ${'PASS'.padStart(6)}  ${'XFAIL'.padStart(5)}  ${'UNEXP'.padStart(5)}  ${'COVERAGE'.padEnd(8)}  STATUS`,
  );
  lines.push('-'.repeat(apiWidth + 40));

  const violatedApis = new Set(audit.fullSpecViolations.map((v) => v.api));
  for (const r of rows) {
    const status =
      r.unexpectedFailures > 0 || violatedApis.has(r.api) ? 'FAIL' : r.expectedFailures > 0 ? 'PASS (xfail)' : 'PASS';
    lines.push(
      `${pad(r.api, apiWidth)}  ${rpad(r.passed, 6)}  ${rpad(r.expectedFailures, 5)}  ${rpad(r.unexpectedFailures, 5)}  ${r.specCoverage.padEnd(8)}  ${status}`,
    );
  }
  lines.push('-'.repeat(apiWidth + 40));
  lines.push(
    `Total: ${audit.total} checks | ${audit.passed} passed | ${audit.expectedFailures} xfail | ${audit.unexpectedFailures.length} unexpected failures | ${audit.staleXfails.length} stale xfails | ${audit.missingXfailTests.length} missing xfails | ${audit.fullSpecViolations.length} full-spec violations`,
  );

  if (audit.unexpectedFailures.length > 0) {
    lines.push('');
    lines.push('Unexpected failures:');
    for (const f of audit.unexpectedFailures) {
      lines.push(`  - [${f.api} / ${f.suite}] ${f.test}: ${f.error ?? 'failed'}`);
    }
  }
  if (audit.staleXfails.length > 0) {
    lines.push('');
    lines.push('Stale xfail entries (these tests now PASS — remove them from tests/conformance/xfail.json):');
    for (const s of audit.staleXfails) {
      lines.push(`  - [${s.api} / ${s.suite}] ${s.test}`);
    }
  }
  if (audit.missingXfailTests.length > 0) {
    lines.push('');
    lines.push('Missing xfail tests (listed in xfail.json but never executed):');
    for (const m of audit.missingXfailTests) {
      lines.push(`  - [${m.api} / ${m.suite}] ${m.test}`);
    }
  }
  if (audit.fullSpecViolations.length > 0) {
    lines.push('');
    lines.push("Mechanical specCoverage: 'full' violations:");
    for (const v of audit.fullSpecViolations) {
      lines.push(`  - ${v.api}: ${v.reason}`);
    }
  }

  return lines.join('\n');
}
