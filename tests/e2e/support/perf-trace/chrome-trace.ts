// Converts an e2e report-1 document into Chrome Trace Event JSON (Perfetto / chrome://tracing).
// Pure: operates solely on the report data with no filesystem or clock side effects.
import type { Report, ReportAttempt, ReportResult, ReportSerialGroup, ReportStep } from 'e2e';

export interface ChromeTraceEvent {
  readonly name: string;
  readonly cat?: string;
  readonly ph: 'X' | 'M';
  readonly ts?: number;
  readonly dur?: number;
  readonly pid: number;
  readonly tid: number;
  readonly args?: Record<string, unknown>;
}

export interface ChromeTraceDocument {
  readonly displayTimeUnit: 'ms';
  readonly metadata: {
    readonly runId: string;
    readonly status: string;
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly durationMs: number;
    readonly targets: readonly string[];
  };
  readonly traceEvents: readonly ChromeTraceEvent[];
}

function toMs(iso: string | undefined, fallback: number): number {
  if (!iso) return fallback;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toUs(timestampMs: number, originMs: number): number {
  return Math.max(0, Math.round((timestampMs - originMs) * 1000));
}

function durUs(durationMs: number): number {
  return Math.max(0, Math.round(durationMs * 1000));
}

function stepDisplayName(step: ReportStep): string {
  if (step.kind === 'step' && step.label) return step.label;
  if (!step.label) return step.api;
  const clipped = step.label.length > 72 ? `${step.label.slice(0, 71)}…` : step.label;
  return `${step.api} ${clipped}`;
}

function pushSteps(
  events: ChromeTraceEvent[],
  steps: readonly ReportStep[],
  pid: number,
  tid: number,
  originMs: number,
  fallbackStartMs: number,
): void {
  for (const step of steps) {
    const stepStartMs = toMs(step.startedAt, fallbackStartMs);
    events.push({
      name: stepDisplayName(step),
      cat: step.kind,
      ph: 'X',
      ts: toUs(stepStartMs, originMs),
      dur: durUs(step.durationMs),
      pid,
      tid,
      args: {
        api: step.api,
        label: step.label,
        status: step.status,
        ...(step.phase ? { phase: step.phase } : {}),
        ...(step.source ? { source: `${step.source.file}:${step.source.line}` } : {}),
        ...(step.error ? { error: step.error.code } : {}),
      },
    });
    for (const ev of step.events) {
      if (!(ev.durationMs > 0)) continue;
      const evStartMs = toMs(ev.startedAt, stepStartMs);
      events.push({
        name: ev.name ? `${ev.kind}:${ev.name}` : ev.kind,
        cat: `event.${ev.kind}`,
        ph: 'X',
        ts: toUs(evStartMs, originMs),
        dur: durUs(ev.durationMs),
        pid,
        tid,
        args: {
          status: ev.status,
          ...(ev.detail ? { detail: ev.detail } : {}),
          ...(ev.code ? { code: ev.code } : {}),
        },
      });
    }
  }
}

interface LaneRegistry {
  pidFor(targetId: string): number;
  tidFor(targetId: string, file: string): number;
}

function createLaneRegistry(events: ChromeTraceEvent[]): LaneRegistry {
  const pids = new Map<string, number>();
  const tids = new Map<string, number>();
  let nextPid = 1;
  let nextTid = 1;

  const pidFor = (targetId: string): number => {
    const existing = pids.get(targetId);
    if (existing !== undefined) return existing;
    const pid = nextPid++;
    pids.set(targetId, pid);
    events.push({
      name: 'process_name',
      ph: 'M',
      pid,
      tid: 0,
      args: { name: targetId },
    });
    return pid;
  };

  const tidFor = (targetId: string, file: string): number => {
    const key = `${targetId}::${file}`;
    const existing = tids.get(key);
    if (existing !== undefined) return existing;
    const pid = pidFor(targetId);
    const tid = nextTid++;
    tids.set(key, tid);
    events.push({
      name: 'thread_name',
      ph: 'M',
      pid,
      tid,
      args: { name: file },
    });
    return tid;
  };

  return { pidFor, tidFor };
}

function emitResultAttempts(
  events: ChromeTraceEvent[],
  result: ReportResult,
  lanes: LaneRegistry,
  originMs: number,
): void {
  if (result.attempts.length === 0) return;
  const pid = lanes.pidFor(result.targetId);
  const tid = lanes.tidFor(result.targetId, result.file);
  const title = result.titlePath.join(' › ');

  for (const attempt of result.attempts) {
    emitAttempt(events, result, title, attempt, pid, tid, originMs);
  }
}

function emitAttempt(
  events: ChromeTraceEvent[],
  result: ReportResult,
  title: string,
  attempt: ReportAttempt,
  pid: number,
  tid: number,
  originMs: number,
): void {
  const startMs = toMs(attempt.startedAt, originMs);
  const suffix = attempt.index > 0 ? ` (retry #${attempt.index})` : '';
  events.push({
    name: `${title}${suffix}`,
    cat: 'test',
    ph: 'X',
    ts: toUs(startMs, originMs),
    dur: durUs(attempt.durationMs),
    pid,
    tid,
    args: {
      status: attempt.status,
      attempt: attempt.index,
      file: result.file,
      line: result.source.line,
      tags: result.tags,
      ...(attempt.error ? { error: attempt.error.code } : {}),
    },
  });
  pushSteps(events, attempt.steps, pid, tid, originMs, startMs);
}

function emitSerialGroup(
  events: ChromeTraceEvent[],
  group: ReportSerialGroup,
  resultsById: ReadonlyMap<string, ReportResult>,
  lanes: LaneRegistry,
  originMs: number,
): void {
  if (group.attempts.length === 0) return;
  const pid = lanes.pidFor(group.targetId);
  const tid = lanes.tidFor(group.targetId, group.file);
  const groupTitle = group.titlePath.join(' › ');

  for (const attempt of group.attempts) {
    const startMs = toMs(attempt.startedAt, originMs);
    events.push({
      name: `[serial] ${groupTitle}${attempt.index > 0 ? ` (retry #${attempt.index})` : ''}`,
      cat: 'serial',
      ph: 'X',
      ts: toUs(startMs, originMs),
      dur: durUs(attempt.durationMs),
      pid,
      tid,
      args: {
        status: attempt.status,
        attempt: attempt.index,
        file: group.file,
      },
    });
    for (const member of attempt.members) {
      const memberStartMs = toMs(member.startedAt, startMs);
      const result = resultsById.get(member.testId);
      const title = result ? result.titlePath.join(' › ') : member.testId;
      events.push({
        name: title,
        cat: 'test',
        ph: 'X',
        ts: toUs(memberStartMs, originMs),
        dur: durUs(member.durationMs),
        pid,
        tid,
        args: {
          status: member.status,
          attempt: attempt.index,
          file: group.file,
          ...(member.error ? { error: member.error.code } : {}),
        },
      });
      pushSteps(events, member.steps, pid, tid, originMs, memberStartMs);
    }
  }
}

/** Builds a Chrome Trace Event document from an e2e report-1 document. */
export function buildChromeTrace(report: Report): ChromeTraceDocument {
  const originMs = toMs(report.run.startedAt, 0);
  const finishedMs = toMs(report.run.finishedAt, originMs);
  const durationMs = report.run.durationMs ?? Math.max(0, finishedMs - originMs);
  const events: ChromeTraceEvent[] = [];
  const lanes = createLaneRegistry(events);

  const resultsById = new Map<string, ReportResult>();
  for (const result of report.run.results) {
    resultsById.set(result.testId, result);
  }

  for (const result of report.run.results) {
    if (!result.selected || result.serialGroupId) continue;
    emitResultAttempts(events, result, lanes, originMs);
  }
  for (const group of report.run.serialGroups) {
    emitSerialGroup(events, group, resultsById, lanes, originMs);
  }

  const executedTargets = [
    ...new Set([
      ...report.run.results.filter((r) => r.selected && r.attempts.length > 0).map((r) => r.targetId),
      ...report.run.serialGroups.filter((g) => g.attempts.length > 0).map((g) => g.targetId),
    ]),
  ];

  return {
    displayTimeUnit: 'ms',
    metadata: {
      runId: report.run.id,
      status: report.run.status,
      startedAt: report.run.startedAt,
      finishedAt: report.run.finishedAt,
      durationMs,
      targets: executedTargets.length > 0 ? executedTargets : report.run.targets.map((t) => t.id),
    },
    traceEvents: events,
  };
}
