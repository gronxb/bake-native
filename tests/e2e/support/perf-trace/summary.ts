// Summarizes timing bottlenecks from an e2e report-1 document into structured metrics and Markdown.
// Pure: no I/O or global state.
import type { Report, ReportResult, ReportStep } from 'e2e';

export interface FileTiming {
  readonly targetId: string;
  readonly file: string;
  readonly tests: number;
  readonly attempts: number;
  readonly totalMs: number;
  readonly maxTestMs: number;
}

export interface TestTiming {
  readonly targetId: string;
  readonly file: string;
  readonly line: number;
  readonly title: string;
  readonly status: string;
  readonly attempts: number;
  readonly totalMs: number;
  readonly finalMs: number;
  readonly retryOverheadMs: number;
}

export interface ApiTiming {
  readonly api: string;
  readonly count: number;
  readonly totalMs: number;
  readonly avgMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export interface SlowStep {
  readonly targetId: string;
  readonly testTitle: string;
  readonly api: string;
  readonly label: string;
  readonly durationMs: number;
  readonly source: string;
}

export interface PerfSummary {
  readonly runId: string;
  readonly status: string;
  readonly targets: readonly string[];
  readonly wallMs: number;
  readonly sumAttemptMs: number;
  readonly retryOverheadMs: number;
  readonly executedTests: number;
  readonly passed: number;
  readonly failed: number;
  readonly flaky: number;
  readonly skipped: number;
  readonly slowestFiles: readonly FileTiming[];
  readonly slowestTests: readonly TestTiming[];
  readonly apiBreakdown: readonly ApiTiming[];
  readonly slowestSteps: readonly SlowStep[];
}

export interface SummarizeOptions {
  readonly topFiles?: number;
  readonly topTests?: number;
  readonly topApis?: number;
  readonly topSteps?: number;
}

function percentile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(sortedAsc.length * p) - 1));
  return sortedAsc[idx];
}

function recordSteps(
  steps: readonly ReportStep[],
  targetId: string,
  testTitle: string,
  byApi: Map<string, number[]>,
  allSteps: SlowStep[],
): void {
  for (const step of steps) {
    // Leaf steps (non-`test.step`) plus `test.step` labels are both tracked; distinguish `test.step`
    // by its label so optimization reports show named phases clearly without double-counting leaf APIs.
    const key = step.kind === 'step' && step.label ? `step:${step.label}` : step.api;
    const list = byApi.get(key) ?? [];
    list.push(step.durationMs);
    byApi.set(key, list);

    if (step.kind !== 'step') {
      allSteps.push({
        targetId,
        testTitle,
        api: step.api,
        label: step.label,
        durationMs: step.durationMs,
        source: `${step.source.file}:${step.source.line}`,
      });
    }
  }
}

/** Extracts bottleneck timing metrics from a finished e2e report-1 document. */
export function summarizePerf(report: Report, options: SummarizeOptions = {}): PerfSummary {
  const { topFiles = 12, topTests = 15, topApis = 15, topSteps = 15 } = options;

  const startedMs = Date.parse(report.run.startedAt);
  const finishedMs = Date.parse(report.run.finishedAt);
  const wallMs =
    report.run.durationMs ??
    (Number.isFinite(startedMs) && Number.isFinite(finishedMs) ? Math.max(0, finishedMs - startedMs) : 0);

  const byFile = new Map<
    string,
    { targetId: string; file: string; tests: number; attempts: number; totalMs: number; maxTestMs: number }
  >();
  const tests: TestTiming[] = [];
  const byApi = new Map<string, number[]>();
  const allSteps: SlowStep[] = [];

  let sumAttemptMs = 0;
  let retryOverheadMs = 0;

  const resultsById = new Map<string, ReportResult>();
  for (const r of report.run.results) resultsById.set(r.testId, r);

  const serialMembersByTest = new Map<string, { durationMs: number; steps: readonly ReportStep[] }[]>();
  for (const group of report.run.serialGroups) {
    for (const attempt of group.attempts) {
      for (const member of attempt.members) {
        const key = `${group.targetId}::${member.testId}`;
        const list = serialMembersByTest.get(key) ?? [];
        list.push({ durationMs: member.durationMs, steps: member.steps });
        serialMembersByTest.set(key, list);
      }
    }
  }

  for (const result of report.run.results) {
    if (!result.selected) continue;
    const runs = result.serialGroupId
      ? (serialMembersByTest.get(`${result.targetId}::${result.testId}`) ?? [])
      : result.attempts.map((a) => ({ durationMs: a.durationMs, steps: a.steps }));

    if (runs.length === 0) continue;

    const title = result.titlePath.join(' › ');
    const totalMs = runs.reduce((acc, r) => acc + r.durationMs, 0);
    const finalMs = runs[runs.length - 1].durationMs;
    const overheadMs = Math.max(0, totalMs - finalMs);

    sumAttemptMs += totalMs;
    retryOverheadMs += overheadMs;

    tests.push({
      targetId: result.targetId,
      file: result.file,
      line: result.source.line,
      title,
      status: result.status,
      attempts: runs.length,
      totalMs,
      finalMs,
      retryOverheadMs: overheadMs,
    });

    const fKey = `${result.targetId}::${result.file}`;
    const f = byFile.get(fKey) ?? {
      targetId: result.targetId,
      file: result.file,
      tests: 0,
      attempts: 0,
      totalMs: 0,
      maxTestMs: 0,
    };
    f.tests += 1;
    f.attempts += runs.length;
    f.totalMs += totalMs;
    f.maxTestMs = Math.max(f.maxTestMs, totalMs);
    byFile.set(fKey, f);

    for (const run of runs) {
      recordSteps(run.steps, result.targetId, title, byApi, allSteps);
    }
  }

  const slowestFiles = [...byFile.values()].sort((a, b) => b.totalMs - a.totalMs).slice(0, topFiles);

  const slowestTests = [...tests].sort((a, b) => b.totalMs - a.totalMs).slice(0, topTests);

  const apiBreakdown: ApiTiming[] = [...byApi.entries()]
    .map(([api, durations]) => {
      const sorted = [...durations].sort((a, b) => a - b);
      const totalMs = sorted.reduce((acc, v) => acc + v, 0);
      return {
        api,
        count: sorted.length,
        totalMs,
        avgMs: Math.round(totalMs / sorted.length),
        p95Ms: Math.round(percentile(sorted, 0.95)),
        maxMs: sorted[sorted.length - 1] ?? 0,
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, topApis);

  const slowestSteps = [...allSteps].sort((a, b) => b.durationMs - a.durationMs).slice(0, topSteps);

  const executedTargets = [...new Set(tests.map((t) => t.targetId))];

  return {
    runId: report.run.id,
    status: report.run.status,
    targets: executedTargets.length > 0 ? executedTargets : report.run.targets.map((t) => t.id),
    wallMs,
    sumAttemptMs,
    retryOverheadMs,
    executedTests: report.run.summary.executed,
    passed: report.run.summary.passed,
    failed: report.run.summary.failed,
    flaky: report.run.summary.flaky,
    skipped: report.run.summary.skipped,
    slowestFiles,
    slowestTests,
    apiBreakdown,
    slowestSteps,
  };
}

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function pct(part: number, whole: number): string {
  if (!(whole > 0)) return '0.0%';
  return `${((part / whole) * 100).toFixed(1)}%`;
}

function cell(text: string, max = 64): string {
  const clean = text.replaceAll('|', '\\|').replaceAll(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Renders a concise Markdown bottleneck report from a `PerfSummary`. */
export function formatPerfSummary(summary: PerfSummary): string {
  const lines: string[] = [
    `# E2E Performance Summary`,
    '',
    `- **Run**: \`${summary.runId}\` (${summary.status})`,
    `- **Targets**: ${summary.targets.join(', ') || 'none'}`,
    `- **Wall time**: ${fmtMs(summary.wallMs)} (attempt sum: ${fmtMs(summary.sumAttemptMs)}, retry overhead: ${fmtMs(summary.retryOverheadMs)})`,
    `- **Results**: ${summary.executedTests} executed (${summary.passed} passed, ${summary.failed} failed, ${summary.flaky} flaky, ${summary.skipped} skipped)`,
    `- **Timeline**: open \`perf-trace.json\` in [Perfetto](https://ui.perfetto.dev) or \`chrome://tracing\``,
    '',
  ];

  if (summary.slowestFiles.length > 0) {
    lines.push(
      '## Slowest files',
      '',
      '| Target | File | Tests | Total | Share | Max test |',
      '| --- | --- | ---: | ---: | ---: | ---: |',
    );
    for (const f of summary.slowestFiles) {
      lines.push(
        `| ${f.targetId} | \`${cell(f.file, 56)}\` | ${f.tests} | ${fmtMs(f.totalMs)} | ${pct(f.totalMs, summary.sumAttemptMs)} | ${fmtMs(f.maxTestMs)} |`,
      );
    }
    lines.push('');
  }

  if (summary.slowestTests.length > 0) {
    lines.push(
      '## Slowest tests',
      '',
      '| Target | Test | Status | Attempts | Total | Retry | Location |',
      '| --- | --- | --- | ---: | ---: | ---: | --- |',
    );
    for (const t of summary.slowestTests) {
      lines.push(
        `| ${t.targetId} | ${cell(t.title, 48)} | ${t.status} | ${t.attempts} | ${fmtMs(t.totalMs)} | ${fmtMs(t.retryOverheadMs)} | \`${t.file}:${t.line}\` |`,
      );
    }
    lines.push('');
  }

  if (summary.apiBreakdown.length > 0) {
    lines.push(
      '## Time by step API / phase',
      '',
      '| API / Phase | Calls | Total | Avg | p95 | Max |',
      '| --- | ---: | ---: | ---: | ---: | ---: |',
    );
    for (const a of summary.apiBreakdown) {
      lines.push(
        `| \`${cell(a.api, 48)}\` | ${a.count} | ${fmtMs(a.totalMs)} | ${fmtMs(a.avgMs)} | ${fmtMs(a.p95Ms)} | ${fmtMs(a.maxMs)} |`,
      );
    }
    lines.push('');
  }

  if (summary.slowestSteps.length > 0) {
    lines.push(
      '## Slowest individual steps',
      '',
      '| Target | Duration | API | Label | Test |',
      '| --- | ---: | --- | --- | --- |',
    );
    for (const s of summary.slowestSteps) {
      lines.push(
        `| ${s.targetId} | ${fmtMs(s.durationMs)} | \`${cell(s.api, 28)}\` | ${cell(s.label, 36)} | ${cell(s.testTitle, 36)} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
