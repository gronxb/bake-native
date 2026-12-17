// Custom e2e Reporter that writes a Perfetto/Chrome trace (`perf-trace.json`) and a concise
// bottleneck report (`perf-summary.md`) into `<output>/` on every E2E run with near-zero overhead.
import path from 'node:path';
import type { FinishedRun, Reporter, ReportFile } from 'e2e';
import { buildChromeTrace } from './chrome-trace.ts';
import { formatPerfSummary, summarizePerf } from './summary.ts';

export { buildChromeTrace } from './chrome-trace.ts';
export { formatPerfSummary, summarizePerf } from './summary.ts';

const VALID_TRACE_MODES = new Set(['off', 'on', 'retain-on-failure', 'on-first-retry', 'on-all-retries']);
export type TraceMode = 'off' | 'on' | 'retain-on-failure' | 'on-first-retry' | 'on-all-retries';

/** Resolves the runner's per-test trace.md mode from E2E_TRACE (default: retain-on-failure). */
export function resolveTraceMode(env: Record<string, string | undefined> = process.env): TraceMode {
  const raw = env.E2E_TRACE?.trim();
  if (raw && VALID_TRACE_MODES.has(raw)) return raw as TraceMode;
  return 'retain-on-failure';
}

export function perfTraceReporter(): Reporter {
  return {
    name: 'perf-trace',
    reportFiles(run: FinishedRun): readonly ReportFile[] {
      const trace = buildChromeTrace(run.report);
      const summary = summarizePerf(run.report);
      return [
        {
          path: path.join(run.outputDir, 'perf-trace.json'),
          content: JSON.stringify(trace),
          label: 'Perf trace',
          note: '(Perfetto / chrome://tracing)',
        },
        {
          path: path.join(run.outputDir, 'perf-summary.md'),
          content: formatPerfSummary(summary),
          label: 'Perf summary',
        },
      ];
    },
  };
}
