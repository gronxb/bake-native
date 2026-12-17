import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { Report } from 'e2e';
import { buildChromeTrace } from './chrome-trace.ts';
import { formatPerfSummary, summarizePerf } from './summary.ts';
import { resolveTraceMode } from './index.ts';

function sampleReport(): Report {
  return {
    schemaVersion: 'report-1',
    run: {
      id: 'run-123',
      specVersion: '0.1',
      runner: { name: 'e2e', version: '0.26.1' },
      status: 'passed',
      exitCode: 0,
      startedAt: '2026-12-17T06:00:00.000Z',
      finishedAt: '2026-12-17T06:00:05.000Z',
      durationMs: 5000,
      project: { id: 'bake-native', configDigest: 'abc' },
      environment: { ci: false, trustNoticeShown: false, os: 'win32', arch: 'x64', runtime: 'node 24' },
      targets: [
        {
          id: 'windows',
          index: 0,
          platform: 'windows',
          environment: 'local',
          engine: { name: 'windows', version: '1', spiVersion: '1' as never },
          capabilities: [],
          artifactCapabilities: [],
          stateCapability: false,
        },
      ],
      serialGroups: [],
      results: [
        {
          id: 'r1',
          testId: 't1',
          kind: 'test',
          declarationIndex: 0,
          titlePath: ['visual parity', 'images matches Chromium'],
          file: 'platform/visual-parity/chromium-parity.e2e.ts',
          source: { file: 'platform/visual-parity/chromium-parity.e2e.ts', line: 42, column: 1 },
          targetId: 'windows',
          platform: 'windows',
          agent: 'default',
          repeat: 0,
          tags: ['media', 'octane/images', 'parity'],
          selected: true,
          status: 'flaky',
          attempts: [
            {
              id: 'a0',
              index: 0,
              status: 'failed',
              startedAt: '2026-12-17T06:00:00.500Z',
              durationMs: 1200,
              artifacts: [],
              secondaryErrors: [],
              cleanup: 'complete',
              error: { category: 'assertion', code: 'ASSERTION_FAILED', message: 'diff', retryable: true },
              steps: [
                {
                  id: 's0',
                  index: 0,
                  kind: 'app',
                  api: 'app.open',
                  label: 'open',
                  source: { file: 'platform/visual-parity/chromium-parity.e2e.ts', line: 44, column: 5 },
                  status: 'passed',
                  startedAt: '2026-12-17T06:00:00.500Z',
                  durationMs: 900,
                  events: [
                    {
                      kind: 'engine',
                      name: 'launch',
                      startedAt: '2026-12-17T06:00:00.500Z',
                      durationMs: 450,
                      status: 'passed',
                    },
                  ],
                  artifacts: [],
                },
              ],
            },
            {
              id: 'a1',
              index: 1,
              status: 'passed',
              startedAt: '2026-12-17T06:00:02.000Z',
              durationMs: 1800,
              artifacts: [],
              secondaryErrors: [],
              cleanup: 'complete',
              steps: [
                {
                  id: 's1',
                  index: 0,
                  kind: 'step',
                  api: 'test.step',
                  label: 'capture chromium reference',
                  source: { file: 'platform/visual-parity/chromium-parity.e2e.ts', line: 50, column: 5 },
                  status: 'passed',
                  startedAt: '2026-12-17T06:00:02.100Z',
                  durationMs: 600,
                  events: [],
                  artifacts: [],
                },
                {
                  id: 's2',
                  index: 1,
                  kind: 'app',
                  api: 'app.screenshot',
                  label: 'native',
                  source: { file: 'platform/visual-parity/chromium-parity.e2e.ts', line: 48, column: 5 },
                  status: 'passed',
                  startedAt: '2026-12-17T06:00:02.700Z',
                  durationMs: 300,
                  events: [],
                  artifacts: [],
                },
              ],
            },
          ],
        },
        {
          id: 'r2',
          testId: 't2',
          kind: 'test',
          declarationIndex: 1,
          titlePath: ['skipped test'],
          file: 'scenarios/other/other.e2e.ts',
          source: { file: 'scenarios/other/other.e2e.ts', line: 10, column: 1 },
          targetId: 'windows',
          platform: 'windows',
          agent: 'default',
          repeat: 0,
          tags: [],
          selected: false,
          status: 'skipped',
          attempts: [],
        },
      ],
      errors: [],
      summary: {
        discovered: 2,
        selected: 1,
        executed: 1,
        passed: 0,
        failed: 0,
        interrupted: 0,
        flaky: 1,
        skipped: 0,
      },
      limits: {} as never,
      usage: {} as never,
    },
  };
}

describe('perf-trace', () => {
  test('buildChromeTrace emits process/thread metadata, attempts, steps, and child events in relative microseconds', () => {
    const trace = buildChromeTrace(sampleReport());
    assert.equal(trace.displayTimeUnit, 'ms');
    assert.equal(trace.metadata.durationMs, 5000);
    assert.deepEqual(trace.metadata.targets, ['windows']);

    const metaNames = trace.traceEvents.filter((e) => e.ph === 'M').map((e) => `${e.name}:${e.args?.name}`);
    assert.deepEqual(metaNames, ['process_name:windows', 'thread_name:platform/visual-parity/chromium-parity.e2e.ts']);

    const tests = trace.traceEvents.filter((e) => e.cat === 'test');
    assert.equal(tests.length, 2);
    assert.equal(tests[0].ts, 500_000);
    assert.equal(tests[0].dur, 1_200_000);
    assert.equal(tests[1].name, 'visual parity › images matches Chromium (retry #1)');
    assert.equal(tests[1].ts, 2_000_000);

    const stepEvent = trace.traceEvents.find((e) => e.cat === 'event.engine');
    assert.ok(stepEvent);
    assert.equal(stepEvent.name, 'engine:launch');
    assert.equal(stepEvent.dur, 450_000);
  });

  test('summarizePerf computes file/test/API rankings and retry overhead', () => {
    const summary = summarizePerf(sampleReport());
    assert.equal(summary.wallMs, 5000);
    assert.equal(summary.sumAttemptMs, 3000);
    assert.equal(summary.retryOverheadMs, 1200);
    assert.equal(summary.slowestFiles.length, 1);
    assert.equal(summary.slowestFiles[0].totalMs, 3000);
    assert.equal(summary.slowestTests[0].attempts, 2);
    assert.equal(summary.slowestTests[0].retryOverheadMs, 1200);

    const apis = summary.apiBreakdown.map((a) => a.api);
    assert.deepEqual(apis, ['app.open', 'step:capture chromium reference', 'app.screenshot']);
    assert.equal(summary.slowestSteps[0].api, 'app.open');
    assert.equal(summary.slowestSteps[0].durationMs, 900);

    const md = formatPerfSummary(summary);
    assert.match(md, /# E2E Performance Summary/);
    assert.match(md, /perf-trace\.json/);
    assert.match(md, /retry overhead: 1\.20s/);
    assert.match(md, /app\.open/);
  });

  test('resolveTraceMode validates E2E_TRACE values and falls back to retain-on-failure', () => {
    assert.equal(resolveTraceMode({}), 'retain-on-failure');
    assert.equal(resolveTraceMode({ E2E_TRACE: 'on' }), 'on');
    assert.equal(resolveTraceMode({ E2E_TRACE: 'off' }), 'off');
    assert.equal(resolveTraceMode({ E2E_TRACE: 'bogus' }), 'retain-on-failure');
  });
});
