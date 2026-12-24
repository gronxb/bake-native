import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isBallCountSustained } from './ranking.ts';

export type TraceSection = 'A' | 'B' | 'C' | 'D' | 'E';
export type TraceSource = 'native' | 'headless' | 'telemetry' | 'reconstructed';
export type TracePhase = 'X' | 'i' | 'C' | 'M' | 'B' | 'E';

export interface TraceEvent {
  name: string;
  cat: string;
  ph: TracePhase;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  s?: 'g' | 'p' | 't';
  args?: Record<string, unknown>;
}

export interface TraceMetadata {
  schemaVersion: 1;
  format: 'bakenative-trace-v1';
  section: TraceSection;
  workload: string;
  armId: string;
  armName: string;
  shortName: string;
  platform: 'ios' | 'android' | 'headless';
  deviceKey?: string;
  deviceName?: string;
  model?: string;
  os?: string;
  refreshHz?: number;
  recordedAt: string;
  commitSha?: string;
  traceSource: TraceSource;
  trialIndex?: number;
  ballCount?: number;
  tapDelayMs?: number;
  renderer?: 'octane' | 'react';
  resumableMode?: string;
  rawLines?: string[];
}

export interface BenchmarkTrace {
  schemaVersion: 1;
  displayTimeUnit: 'ms';
  metadata: TraceMetadata;
  traceEvents: TraceEvent[];
}

export interface TraceSpanSummary {
  name: string;
  label: string;
  cat: string;
  startMs: number;
  durMs: number;
  endMs: number;
  kind: 'span' | 'milestone';
}

export interface TraceSummary {
  traceSource: TraceSource;
  traceFile?: string;
  totalMs: number;
  spans: TraceSpanSummary[];
  milestones: Record<string, number>;
  counters?: Record<string, number>;
}

export interface CaptureLike {
  coldLine?: string | null;
  hydratedLine?: string | null;
  scrollLine?: string | null;
  ballsLine?: string | null;
  interactionLine?: string | null;
  traceLine?: string | null;
  amStartTotalTimeMs?: number;
  pssMb?: number;
  rawLines?: string[];
}

export interface TraceBuildContext {
  section: TraceSection;
  workload: string;
  armId: string;
  armName: string;
  shortName: string;
  platform: 'ios' | 'android' | 'headless';
  deviceKey?: string;
  deviceName?: string;
  model?: string;
  os?: string;
  refreshHz?: number;
  recordedAt?: string;
  commitSha?: string;
  trialIndex?: number;
  ballCount?: number;
  tapDelayMs?: number;
  renderer?: 'octane' | 'react';
  resumableMode?: string;
}

export interface CoinListRunMetrics {
  fps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  drops16?: number;
  drops25: number;
  cpuMsPerSec: number;
  memEndMb: number;
  memBeforeHermesMb?: number;
  viewsCreatedOnAdopt?: number;
}

export interface BallsTrialMetrics {
  id: string;
  name: string;
  shortName: string;
  fps: number;
  rafPerSec?: number;
  stalledJs?: boolean;
  renderedBalls?: number;
  movedBalls?: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  drops25: number;
  cpuMsPerSec: number;
  memEndMb: number;
  thermalState?: number;
  viewsCreatedOnAdopt?: number;
  sustained: boolean;
}

export interface ColdStartTrialMetrics {
  committedMs: number;
  jsReadyMs?: number;
  didLoadMs?: number;
  firstLaidOutMs?: number;
  amStartMs?: number;
  memMb: number;
  memBeforeHermesMb?: number;
  matchedViews: number;
  totalViews: number;
  loadedImages: number;
  firstCommitMs?: number;
  hermesCreateMs?: number;
  evalMs?: number;
  viewsCreatedOnAdopt?: number;
}

export interface FirstInteractionTrialMetrics {
  tapDelayMs: number;
  firstContentMs: number;
  firstInputMs: number;
  firstSuccessfulInteractionMs: number;
  firstTapLatencyMs: number;
  earlyTapCaptured: boolean;
  eventQueuedBeforeJs: boolean;
  jsReadyMs?: number;
  secondTapLatencyMs?: number;
  memMb?: number;
  viewsCreatedOnAdopt?: number;
}

export interface ResumabilityTrialMetrics {
  bakedLoaded: boolean;
  viewsCreatedOnAdopt: number;
  viewsCreatedOnIdleAdopt: number;
  bakedCommitMs: number;
  hermesInitMs: number;
  evalBundleMs: number;
  postCommitMs: number;
  jsReadyMs: number;
  idleWakeMs: number;
  interactionMs: number;
  secondInteractionMs?: number;
  tapHandled: boolean;
  earlyTapCaptured?: boolean;
  chunksLoadedOnBoot: number;
  chunksLoadedAfterIdle: number;
  chunksLoadedAfterTap: number;
  chunksLoaded: string[];
  bundleBytes: number;
}

export interface TraceDiffEntry {
  name: string;
  label: string;
  kind: 'span' | 'milestone' | 'counter';
  before: number;
  after: number;
  delta: number;
  deltaPct: number | null;
  unit: string;
}

export interface TraceDiffReport {
  beforeLabel: string;
  afterLabel: string;
  spans: TraceDiffEntry[];
  milestones: TraceDiffEntry[];
  counters: TraceDiffEntry[];
}

export const TRACE_TID = {
  MAIN: 1,
  JS: 2,
  WINDOW: 3,
  COUNTERS: 4,
} as const;

const SPAN_LABELS: Record<string, string> = {
  native_init: 'Native init',
  snapshot_decode_commit: 'Baked snapshot commit',
  first_layout: 'First layout',
  first_content: 'First content',
  hermes_init: 'Hermes VM init',
  boot_eval: 'Boot bundle eval',
  adopt_commit: 'Adopt / post commit',
  js_ready: 'JS ready',
  idle_wake: 'Idle pre-wake',
  first_user_input: 'First user input',
  event_queued: 'Pre-Hermes event queued',
  qrl_chunk_load: 'Lazy / QRL chunk load',
  handler_exec: 'Handler & UI commit',
  first_interaction_presented: 'First interaction presented',
  second_user_input: 'Second user input',
  second_handler_exec: 'Second tap handler',
  second_interaction_presented: 'Second interaction presented',
  scroll_window: 'Scroll steady-state',
  balls_window: 'Balls steady-state',
};

const TIMELINE_ORDER = [
  'native_init',
  'snapshot_decode_commit',
  'first_layout',
  'first_content',
  'hermes_init',
  'boot_eval',
  'adopt_commit',
  'js_ready',
  'idle_wake',
  'first_user_input',
  'event_queued',
  'qrl_chunk_load',
  'handler_exec',
  'first_interaction_presented',
  'second_user_input',
  'second_handler_exec',
  'second_interaction_presented',
];

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function msToUs(ms: number): number {
  return Math.max(0, Math.round(ms * 1000));
}

export function usToMs(us: number): number {
  return round3(us / 1000);
}

export function parseTelemetryKV(line: string | null | undefined): Record<string, string> {
  if (!line) return {};
  const out: Record<string, string> = {};
  const rateMatch = line.match(/\brateText=(.+?)(?:\s+[a-zA-Z0-9_]+=|$)/);
  for (const m of line.matchAll(/(\w+)=([^\s]+)/g)) {
    out[m[1]] = m[2];
  }
  if (rateMatch) {
    out.rateText = rateMatch[1].trim();
  }
  return out;
}

function num(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

const WINDOW_FIELDS = ['fps', 'p50Ms', 'p95Ms', 'p99Ms', 'drops25', 'cpuMsPerSec', 'memEndMb'] as const;
type WindowMetrics = Record<(typeof WINDOW_FIELDS)[number], number>;

/** A measurement the ranking reads. A lost one must not become 0: 0 ms and 0 drops would win. */
function measured(
  value: unknown,
  field: string,
  arm: { shortName: string; deviceKey?: string; workload: string; ballCount?: number },
): number {
  const n = num(value);
  if (n !== undefined) return n;
  const where = [arm.shortName, arm.deviceKey, arm.workload, arm.ballCount].filter((v) => v !== undefined).join(' ');
  throw new Error(`Trace for ${where} has no measurement for ${field}`);
}

function windowMetrics(
  event: 'scroll_window' | 'balls_window',
  args: Record<string, unknown>,
  arm: Parameters<typeof measured>[2],
): WindowMetrics {
  const out = {} as WindowMetrics;
  for (const field of WINDOW_FIELDS) out[field] = measured(args[field], `${event}.${field}`, arm);
  return out;
}

function bool(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === '1' || val === 1) return true;
  if (val === 'false' || val === '0' || val === 0) return false;
  return undefined;
}

export function createThreadMetadataEvents(armLabel: string): TraceEvent[] {
  return [
    { name: 'process_name', cat: '__metadata', ph: 'M', ts: 0, pid: 1, tid: 0, args: { name: armLabel } },
    {
      name: 'thread_name',
      cat: '__metadata',
      ph: 'M',
      ts: 0,
      pid: 1,
      tid: TRACE_TID.MAIN,
      args: { name: 'Main / UI' },
    },
    {
      name: 'thread_name',
      cat: '__metadata',
      ph: 'M',
      ts: 0,
      pid: 1,
      tid: TRACE_TID.JS,
      args: { name: 'JS / Hermes' },
    },
    {
      name: 'thread_name',
      cat: '__metadata',
      ph: 'M',
      ts: 0,
      pid: 1,
      tid: TRACE_TID.WINDOW,
      args: { name: 'Steady-State Window' },
    },
    {
      name: 'thread_name',
      cat: '__metadata',
      ph: 'M',
      ts: 0,
      pid: 1,
      tid: TRACE_TID.COUNTERS,
      args: { name: 'Counters' },
    },
  ];
}

export interface NativeTracePayload {
  events: Array<{
    name: string;
    cat?: string;
    ph?: TracePhase;
    tsUs?: number;
    durUs?: number;
    tsMs?: number;
    durMs?: number;
    tid?: number;
    args?: Record<string, unknown>;
  }>;
}

/** Parse a `BAKE_IOS_TRACE {...}` or `BENCH_TRACE {...}` line emitted by native hosts. */
export function parseNativeTraceLine(line: string | null | undefined): NativeTracePayload | null {
  if (!line) return null;
  const idx = line.indexOf('{');
  if (idx < 0) return null;
  try {
    const parsed = JSON.parse(line.slice(idx));
    const events = Array.isArray(parsed?.events)
      ? parsed.events
      : Array.isArray(parsed?.traceEvents)
        ? parsed.traceEvents
        : null;
    if (!events) return null;
    return { events };
  } catch {
    return null;
  }
}

function normalizeNativeEvents(payload: NativeTracePayload): TraceEvent[] {
  const out: TraceEvent[] = [];
  for (const raw of payload.events) {
    if (!raw || typeof raw.name !== 'string') continue;
    const ph: TracePhase = raw.ph ?? (raw.durUs !== undefined || raw.durMs !== undefined ? 'X' : 'i');
    const ts =
      typeof raw.tsUs === 'number'
        ? Math.max(0, Math.round(raw.tsUs))
        : typeof raw.tsMs === 'number'
          ? msToUs(raw.tsMs)
          : 0;
    const dur =
      ph === 'X'
        ? typeof raw.durUs === 'number'
          ? Math.max(0, Math.round(raw.durUs))
          : typeof raw.durMs === 'number'
            ? msToUs(raw.durMs)
            : 0
        : undefined;
    const ev: TraceEvent = {
      name: raw.name,
      cat: raw.cat ?? 'lifecycle',
      ph,
      ts,
      ...(dur !== undefined ? { dur } : {}),
      pid: 1,
      tid: raw.tid ?? TRACE_TID.MAIN,
      ...(ph === 'i' ? { s: 'p' as const } : {}),
      ...(raw.args ? { args: raw.args } : {}),
    };
    out.push(ev);
  }
  return out;
}

function hasEvent(events: readonly TraceEvent[], name: string): boolean {
  return events.some((e) => e.name === name);
}

function findEvent(events: readonly TraceEvent[], name: string): TraceEvent | undefined {
  return events.find((e) => e.name === name);
}

function findEvents(events: readonly TraceEvent[], name: string): TraceEvent[] {
  return events.filter((e) => e.name === name);
}

/**
 * Convert any physical-device LaunchCapture into a canonical Perfetto/Chrome Trace.
 * When native `BAKE_IOS_TRACE` / `BENCH_TRACE` is present, its exact in-process
 * microsecond events are preserved as ground truth (`traceSource: 'native'`);
 * otherwise structured markers normalize into the exact same schema (`traceSource: 'telemetry'`).
 */
export function buildTraceFromLaunchCapture(capture: CaptureLike, ctx: TraceBuildContext): BenchmarkTrace {
  const nativePayload = parseNativeTraceLine(capture.traceLine);
  const traceSource: TraceSource = nativePayload ? 'native' : 'telemetry';
  const events: TraceEvent[] = [...createThreadMetadataEvents(ctx.shortName)];

  if (nativePayload) {
    events.push(...normalizeNativeEvents(nativePayload));
  }

  if (!hasEvent(events, 'process_start')) {
    events.push({ name: 'process_start', cat: 'lifecycle', ph: 'i', ts: 0, pid: 1, tid: TRACE_TID.MAIN, s: 'p' });
  }

  const c = parseTelemetryKV(capture.coldLine);
  const h = parseTelemetryKV(capture.hydratedLine);
  const s = parseTelemetryKV(capture.scrollLine);
  const b = parseTelemetryKV(capture.ballsLine);
  const inter = parseTelemetryKV(capture.interactionLine);

  const didLoadMs = num(c.didLoadMs);
  const firstLaidOutMs = num(c.firstLaidOutMs);
  const firstCommittedMs = num(c.firstCommittedMs ?? c.processToFirstContentMs);
  const firstCommitMs = num(h.firstCommitMs);
  const hermesCreateMs = num(h.hermesCreateMs);
  const evalMs = num(h.evalMs);
  const processHydratedMs = num(h.processHydratedMs ?? h.processToHydratedMs);

  if (didLoadMs !== undefined && !hasEvent(events, 'native_init')) {
    events.push({
      name: 'native_init',
      cat: 'lifecycle',
      ph: 'X',
      ts: 0,
      dur: msToUs(didLoadMs),
      pid: 1,
      tid: TRACE_TID.MAIN,
    });
  }

  if (firstCommitMs !== undefined && firstCommitMs > 0 && !hasEvent(events, 'snapshot_decode_commit')) {
    const startMs =
      didLoadMs !== undefined
        ? didLoadMs
        : firstCommittedMs !== undefined
          ? Math.max(0, firstCommittedMs - firstCommitMs)
          : 0;
    events.push({
      name: 'snapshot_decode_commit',
      cat: 'baked',
      ph: 'X',
      ts: msToUs(startMs),
      dur: msToUs(firstCommitMs),
      pid: 1,
      tid: TRACE_TID.MAIN,
      args: {
        bakedLoaded: bool(h.baked) ?? true,
        viewsBeforeHermes: num(h.viewsBeforeHermes),
      },
    });
  }

  if (firstLaidOutMs !== undefined && !hasEvent(events, 'first_layout')) {
    events.push({
      name: 'first_layout',
      cat: 'render',
      ph: 'i',
      ts: msToUs(firstLaidOutMs),
      pid: 1,
      tid: TRACE_TID.MAIN,
      s: 'p',
    });
  }

  if (firstCommittedMs !== undefined && !hasEvent(events, 'first_content')) {
    events.push({
      name: 'first_content',
      cat: 'render',
      ph: 'i',
      ts: msToUs(firstCommittedMs),
      pid: 1,
      tid: TRACE_TID.MAIN,
      s: 'p',
      args: {
        matchedViews: num(c.matchedViews) ?? 0,
        totalViews: num(c.totalViews ?? c.matchedViews) ?? 0,
        loadedImages: num(c.loadedImages) ?? 0,
        ...(didLoadMs !== undefined ? { didLoadMs } : {}),
        ...(capture.amStartTotalTimeMs !== undefined ? { amStartMs: capture.amStartTotalTimeMs } : {}),
        ...(num(c.memMb ?? c.memAtFirstMb ?? capture.pssMb) !== undefined
          ? { memAtFirstMb: num(c.memMb ?? c.memAtFirstMb ?? capture.pssMb) }
          : {}),
      },
    });
  }

  if (processHydratedMs !== undefined || hermesCreateMs !== undefined || evalMs !== undefined) {
    const hDur = hermesCreateMs ?? 0;
    const eDur = evalMs ?? 0;
    const jsStartMs =
      processHydratedMs !== undefined
        ? Math.max(firstCommittedMs ?? 0, processHydratedMs - hDur - eDur)
        : (firstCommittedMs ?? didLoadMs ?? 0);

    if (hermesCreateMs !== undefined && !hasEvent(events, 'hermes_init')) {
      events.push({
        name: 'hermes_init',
        cat: 'hermes',
        ph: 'X',
        ts: msToUs(jsStartMs),
        dur: msToUs(hermesCreateMs),
        pid: 1,
        tid: TRACE_TID.JS,
      });
    }
    if (evalMs !== undefined && !hasEvent(events, 'boot_eval')) {
      events.push({
        name: 'boot_eval',
        cat: 'hermes',
        ph: 'X',
        ts: msToUs(jsStartMs + hDur),
        dur: msToUs(evalMs),
        pid: 1,
        tid: TRACE_TID.JS,
      });
    }
    if (processHydratedMs !== undefined && !hasEvent(events, 'js_ready')) {
      events.push({
        name: 'js_ready',
        cat: 'hermes',
        ph: 'i',
        ts: msToUs(processHydratedMs),
        pid: 1,
        tid: TRACE_TID.JS,
        s: 'p',
        args: {
          ...(num(h.viewsCreatedOnAdopt) !== undefined ? { viewsCreatedOnAdopt: num(h.viewsCreatedOnAdopt) } : {}),
          ...(num(h.adoptedNodes) !== undefined ? { adoptedNodes: num(h.adoptedNodes) } : {}),
          ...(num(h.viewsBeforeHermes) !== undefined ? { viewsBeforeHermes: num(h.viewsBeforeHermes) } : {}),
          ...(num(h.firstCommitMs) !== undefined ? { firstCommitMs: num(h.firstCommitMs) } : {}),
          ...(num(h.memBeforeHermesMb) !== undefined ? { memBeforeHermesMb: num(h.memBeforeHermesMb) } : {}),
          ...(num(h.memAfterHydrateMb) !== undefined ? { memAfterHydrateMb: num(h.memAfterHydrateMb) } : {}),
        },
      });
    } else if (hasEvent(events, 'js_ready') && Object.keys(h).length > 0) {
      const existing = findEvent(events, 'js_ready')!;
      existing.args = {
        ...existing.args,
        ...(num(h.viewsCreatedOnAdopt) !== undefined ? { viewsCreatedOnAdopt: num(h.viewsCreatedOnAdopt) } : {}),
        ...(num(h.memBeforeHermesMb) !== undefined ? { memBeforeHermesMb: num(h.memBeforeHermesMb) } : {}),
        ...(num(h.firstCommitMs) !== undefined ? { firstCommitMs: num(h.firstCommitMs) } : {}),
      };
    }
  }

  // Enrich first_content args if native trace emitted first_content without counts
  if (hasEvent(events, 'first_content') && Object.keys(c).length > 0) {
    const fc = findEvent(events, 'first_content')!;
    fc.args = {
      matchedViews: num(c.matchedViews) ?? num(fc.args?.matchedViews) ?? 0,
      totalViews: num(c.totalViews ?? c.matchedViews) ?? num(fc.args?.totalViews) ?? 0,
      loadedImages: num(c.loadedImages) ?? num(fc.args?.loadedImages) ?? 0,
      ...(didLoadMs !== undefined ? { didLoadMs } : {}),
      ...(capture.amStartTotalTimeMs !== undefined ? { amStartMs: capture.amStartTotalTimeMs } : {}),
      ...(num(c.memMb ?? c.memAtFirstMb ?? capture.pssMb) !== undefined
        ? { memAtFirstMb: num(c.memMb ?? c.memAtFirstMb ?? capture.pssMb) }
        : {}),
      ...fc.args,
    };
  }

  // Memory counters
  const memBefore = num(h.memBeforeHermesMb);
  const memFirst = num(c.memMb ?? c.memAtFirstMb);
  const memAfter = num(h.memAfterHydrateMb);
  if (memBefore !== undefined) {
    events.push({
      name: 'memory_mb',
      cat: 'metric',
      ph: 'C',
      ts: msToUs(firstCommittedMs ?? didLoadMs ?? 0),
      pid: 1,
      tid: TRACE_TID.COUNTERS,
      args: { memBeforeHermesMb: memBefore },
    });
  }
  if (memFirst !== undefined) {
    events.push({
      name: 'memory_mb',
      cat: 'metric',
      ph: 'C',
      ts: msToUs(firstCommittedMs ?? 0),
      pid: 1,
      tid: TRACE_TID.COUNTERS,
      args: { memAtFirstMb: memFirst },
    });
  }
  if (memAfter !== undefined && processHydratedMs !== undefined) {
    events.push({
      name: 'memory_mb',
      cat: 'metric',
      ph: 'C',
      ts: msToUs(processHydratedMs),
      pid: 1,
      tid: TRACE_TID.COUNTERS,
      args: { memAfterHydrateMb: memAfter },
    });
  }

  // Section A: Scroll steady-state window
  if (Object.keys(s).length > 0) {
    const elapsedMs = (num(s.elapsedS) ?? 8) * 1000;
    const windowStartMs = Math.max(processHydratedMs ?? firstCommittedMs ?? 0, 1200);
    const existing = findEvent(events, 'scroll_window');
    const scrollArgs = {
      ...windowMetrics(
        'scroll_window',
        {
          ...s,
          drops25: s.drops25 ?? s.late25,
          memEndMb: s.memEndMb ?? s.pssMb ?? capture.pssMb,
          ...existing?.args,
        },
        ctx,
      ),
      ...(num(s.drops16) !== undefined ? { drops16: num(s.drops16) } : {}),
      ...(num(s.frames) !== undefined ? { frames: num(s.frames) } : {}),
      ...(memBefore !== undefined ? { memBeforeHermesMb: memBefore } : {}),
      ...(num(h.viewsCreatedOnAdopt) !== undefined ? { viewsCreatedOnAdopt: num(h.viewsCreatedOnAdopt) } : {}),
    };
    if (existing) {
      existing.args = { ...scrollArgs, ...existing.args };
    } else {
      events.push({
        name: 'scroll_window',
        cat: 'window',
        ph: 'X',
        ts: msToUs(windowStartMs),
        dur: msToUs(elapsedMs),
        pid: 1,
        tid: TRACE_TID.WINDOW,
        args: scrollArgs,
      });
    }
    events.push({
      name: 'window_metrics',
      cat: 'metric',
      ph: 'C',
      ts: msToUs(windowStartMs + elapsedMs),
      pid: 1,
      tid: TRACE_TID.COUNTERS,
      args: { fps: scrollArgs.fps, cpuMsPerSec: scrollArgs.cpuMsPerSec, memEndMb: scrollArgs.memEndMb },
    });
  }

  // Section B: Balls steady-state window
  if (Object.keys(b).length > 0) {
    const elapsedMs = (num(b.elapsedS) ?? 8) * 1000;
    const windowStartMs = Math.max(processHydratedMs ?? firstCommittedMs ?? 0, 2000);
    const rateText = b.rateText ?? '';
    const rafMatch = rateText.match(/(\d+)\s*rAF/i) ?? rateText.match(/^\s*(\d+)\b/);
    const rafPerSec = rafMatch ? Number(rafMatch[1]) : undefined;
    const renderedBalls = num(b.renderedBalls ?? b.visibleCircles);
    const movedBalls = num(b.movedBalls);
    const existing = findEvent(events, 'balls_window');
    const ballsArgs = {
      count: ctx.ballCount ?? num(b.count),
      ...windowMetrics(
        'balls_window',
        {
          ...b,
          drops25: b.drops25 ?? b.late25,
          memEndMb: b.memEndMb ?? b.pssMb ?? capture.pssMb,
          ...existing?.args,
        },
        ctx,
      ),
      ...(rafPerSec !== undefined ? { rafPerSec } : {}),
      ...(rateText ? { rateText } : {}),
      ...(renderedBalls !== undefined ? { renderedBalls } : {}),
      ...(movedBalls !== undefined ? { movedBalls } : {}),
      ...(num(b.thermalState) !== undefined ? { thermalState: num(b.thermalState) } : {}),
      ...(num(h.viewsCreatedOnAdopt) !== undefined ? { viewsCreatedOnAdopt: num(h.viewsCreatedOnAdopt) } : {}),
    };
    if (existing) {
      existing.args = { ...ballsArgs, ...existing.args };
    } else {
      events.push({
        name: 'balls_window',
        cat: 'window',
        ph: 'X',
        ts: msToUs(windowStartMs),
        dur: msToUs(elapsedMs),
        pid: 1,
        tid: TRACE_TID.WINDOW,
        args: ballsArgs,
      });
    }
  }

  // Section D: First Interaction telemetry
  if (Object.keys(inter).length > 0) {
    const fcMs = num(inter.firstContentMs) ?? firstCommittedMs ?? 0;
    const tapDelayMs = num(inter.tapDelayMs) ?? ctx.tapDelayMs ?? 0;
    const firstInputMs = num(inter.firstInputMs) ?? fcMs + tapDelayMs;
    const firstInteractionMs = num(inter.firstInteractionMs ?? inter.firstSuccessfulInteractionMs);
    const firstTapLatencyMs =
      num(inter.firstTapLatencyMs) ??
      (firstInteractionMs !== undefined ? Math.max(0, firstInteractionMs - firstInputMs) : undefined);
    const earlyTapCaptured = bool(inter.earlyTapCaptured) ?? firstInteractionMs !== undefined;
    const eventQueuedBeforeJs = bool(inter.eventQueuedBeforeJs) ?? false;
    const secondInputMs = num(inter.secondInputMs);
    const secondInteractionMs = num(inter.secondInteractionMs);
    const secondTapLatencyMs =
      num(inter.secondTapLatencyMs) ??
      (secondInputMs !== undefined && secondInteractionMs !== undefined
        ? Math.max(0, secondInteractionMs - secondInputMs)
        : undefined);
    const interMemMb = num(inter.memMb ?? capture.pssMb);

    if (!hasEvent(events, 'first_content') && fcMs > 0) {
      events.push({
        name: 'first_content',
        cat: 'render',
        ph: 'i',
        ts: msToUs(fcMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
      });
    }
    if (!hasEvent(events, 'first_user_input')) {
      events.push({
        name: 'first_user_input',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(firstInputMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
        args: { tapDelayMs, target: inter.target ?? 'Orders' },
      });
    }
    if (eventQueuedBeforeJs && !hasEvent(events, 'event_queued')) {
      events.push({
        name: 'event_queued',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(firstInputMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
        args: { reason: 'pre-hermes' },
      });
    }
    if (firstInteractionMs !== undefined && !hasEvent(events, 'first_interaction_presented')) {
      const execStart = Math.max(firstInputMs, processHydratedMs ?? firstInputMs);
      if (!hasEvent(events, 'handler_exec') && firstInteractionMs >= execStart) {
        events.push({
          name: 'handler_exec',
          cat: 'interaction',
          ph: 'X',
          ts: msToUs(execStart),
          dur: msToUs(firstInteractionMs - execStart),
          pid: 1,
          tid: TRACE_TID.JS,
        });
      }
      events.push({
        name: 'first_interaction_presented',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(firstInteractionMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
        args: {
          tapDelayMs,
          firstContentMs: fcMs,
          firstInputMs,
          firstTapLatencyMs,
          earlyTapCaptured,
          eventQueuedBeforeJs,
          ...(secondTapLatencyMs !== undefined ? { secondTapLatencyMs } : {}),
          ...(interMemMb !== undefined ? { memMb: interMemMb } : {}),
        },
      });
    } else if (hasEvent(events, 'first_interaction_presented')) {
      const ev = findEvent(events, 'first_interaction_presented')!;
      ev.args = {
        tapDelayMs,
        firstContentMs: fcMs,
        firstInputMs,
        firstTapLatencyMs,
        earlyTapCaptured,
        eventQueuedBeforeJs,
        ...(secondTapLatencyMs !== undefined ? { secondTapLatencyMs } : {}),
        ...(interMemMb !== undefined ? { memMb: interMemMb } : {}),
        ...ev.args,
      };
    } else if (!earlyTapCaptured && !hasEvent(events, 'first_interaction_dropped')) {
      events.push({
        name: 'first_interaction_dropped',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(firstInputMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
        args: { tapDelayMs, firstContentMs: fcMs, firstInputMs, earlyTapCaptured: false, eventQueuedBeforeJs },
      });
    }
    if (
      secondInputMs !== undefined &&
      secondInteractionMs !== undefined &&
      !hasEvent(events, 'second_interaction_presented')
    ) {
      events.push({
        name: 'second_user_input',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(secondInputMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
      });
      events.push({
        name: 'second_handler_exec',
        cat: 'interaction',
        ph: 'X',
        ts: msToUs(secondInputMs),
        dur: msToUs(Math.max(0, secondInteractionMs - secondInputMs)),
        pid: 1,
        tid: TRACE_TID.JS,
      });
      events.push({
        name: 'second_interaction_presented',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(secondInteractionMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
        args: { secondTapLatencyMs },
      });
    }
  }

  events.sort((a, bEv) => (a.ph === 'M' ? -1 : 0) - (bEv.ph === 'M' ? -1 : 0) || a.ts - bEv.ts);

  return {
    schemaVersion: 1,
    displayTimeUnit: 'ms',
    metadata: {
      schemaVersion: 1,
      format: 'bakenative-trace-v1',
      section: ctx.section,
      workload: ctx.workload,
      armId: ctx.armId,
      armName: ctx.armName,
      shortName: ctx.shortName,
      platform: ctx.platform,
      ...(ctx.deviceKey ? { deviceKey: ctx.deviceKey } : {}),
      ...(ctx.deviceName ? { deviceName: ctx.deviceName } : {}),
      ...(ctx.model ? { model: ctx.model } : {}),
      ...(ctx.os ? { os: ctx.os } : {}),
      ...(ctx.refreshHz !== undefined ? { refreshHz: ctx.refreshHz } : {}),
      recordedAt: ctx.recordedAt ?? new Date().toISOString(),
      ...(ctx.commitSha ? { commitSha: ctx.commitSha } : {}),
      traceSource,
      ...(ctx.trialIndex !== undefined ? { trialIndex: ctx.trialIndex } : {}),
      ...(ctx.ballCount !== undefined ? { ballCount: ctx.ballCount } : {}),
      ...(ctx.tapDelayMs !== undefined ? { tapDelayMs: ctx.tapDelayMs } : {}),
      ...(ctx.renderer ? { renderer: ctx.renderer } : {}),
      ...(ctx.resumableMode ? { resumableMode: ctx.resumableMode } : {}),
      ...(capture.rawLines?.length ? { rawLines: capture.rawLines } : {}),
    },
    traceEvents: events,
  };
}

/**
 * Convert a `bake_headless` JSON run into a canonical Perfetto/Chrome Trace.
 */
export function buildTraceFromHeadlessRun(raw: Record<string, any>, ctx: TraceBuildContext): BenchmarkTrace {
  const events: TraceEvent[] = [...createThreadMetadataEvents(ctx.shortName)];

  if (Array.isArray(raw.traceEvents) && raw.traceEvents.length > 0) {
    events.push(...normalizeNativeEvents({ events: raw.traceEvents }));
  } else {
    let cursorMs = 0;
    events.push({ name: 'process_start', cat: 'lifecycle', ph: 'i', ts: 0, pid: 1, tid: TRACE_TID.MAIN, s: 'p' });
    const bakedCommitMs = num(raw.bakedCommitMs) ?? 0;
    if (bakedCommitMs > 0 || raw.bakedLoaded) {
      events.push({
        name: 'snapshot_decode_commit',
        cat: 'baked',
        ph: 'X',
        ts: msToUs(cursorMs),
        dur: msToUs(bakedCommitMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        args: { bakedLoaded: Boolean(raw.bakedLoaded), viewsBeforeHermes: num(raw.viewsBeforeHermes) ?? 0 },
      });
      cursorMs += bakedCommitMs;
      events.push({
        name: 'first_content',
        cat: 'render',
        ph: 'i',
        ts: msToUs(cursorMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
      });
    }
    const hermesInitMs = num(raw.hermesInitMs) ?? 0;
    events.push({
      name: 'hermes_init',
      cat: 'hermes',
      ph: 'X',
      ts: msToUs(cursorMs),
      dur: msToUs(hermesInitMs),
      pid: 1,
      tid: TRACE_TID.JS,
    });
    cursorMs += hermesInitMs;

    const evalBundleMs = num(raw.evalBundleMs) ?? 0;
    events.push({
      name: 'boot_eval',
      cat: 'hermes',
      ph: 'X',
      ts: msToUs(cursorMs),
      dur: msToUs(evalBundleMs),
      pid: 1,
      tid: TRACE_TID.JS,
      args: { bundleBytes: num(raw.bundleBytes) ?? 0 },
    });
    cursorMs += evalBundleMs;

    const postCommitMs = num(raw.postCommitMs) ?? 0;
    events.push({
      name: 'adopt_commit',
      cat: 'hermes',
      ph: 'X',
      ts: msToUs(cursorMs),
      dur: msToUs(postCommitMs),
      pid: 1,
      tid: TRACE_TID.MAIN,
      args: { viewsCreatedOnAdopt: num(raw.viewsCreatedOnAdopt) ?? 0 },
    });
    cursorMs += postCommitMs;

    events.push({
      name: 'js_ready',
      cat: 'hermes',
      ph: 'i',
      ts: msToUs(cursorMs),
      pid: 1,
      tid: TRACE_TID.JS,
      s: 'p',
      args: {
        jsReadyMs: num(raw.jsReadyMs) ?? round3(hermesInitMs + evalBundleMs + postCommitMs),
        viewsCreatedOnAdopt: num(raw.viewsCreatedOnAdopt) ?? 0,
        chunksLoadedOnBoot: num(raw.chunksLoadedOnBoot) ?? 0,
      },
    });

    const idleWakeMs = num(raw.idleWakeMs) ?? 0;
    if (idleWakeMs > 0) {
      events.push({
        name: 'idle_wake',
        cat: 'hermes',
        ph: 'X',
        ts: msToUs(cursorMs),
        dur: msToUs(idleWakeMs),
        pid: 1,
        tid: TRACE_TID.JS,
        args: {
          viewsCreatedOnIdleAdopt: num(raw.viewsCreatedOnIdleAdopt) ?? 0,
          chunksLoadedAfterIdle: num(raw.chunksLoadedAfterIdle) ?? 0,
        },
      });
      cursorMs += idleWakeMs;
    }

    const interactionMs = num(raw.interactionMs) ?? 0;
    if (raw.tapHandled || interactionMs > 0) {
      events.push({
        name: 'first_user_input',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(cursorMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
      });
      events.push({
        name: 'handler_exec',
        cat: 'interaction',
        ph: 'X',
        ts: msToUs(cursorMs),
        dur: msToUs(interactionMs),
        pid: 1,
        tid: TRACE_TID.JS,
        args: {
          tapHandled: Boolean(raw.tapHandled),
          chunksLoadedAfterTap: num(raw.chunksLoadedAfterTap) ?? 0,
        },
      });
      cursorMs += interactionMs;
      events.push({
        name: 'first_interaction_presented',
        cat: 'interaction',
        ph: 'i',
        ts: msToUs(cursorMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
        s: 'p',
        args: { interactionMs, tapHandled: Boolean(raw.tapHandled) },
      });
    }
  }

  // Always attach canonical summary counters for trace-first derivation
  const maxTs = events.reduce((m, e) => Math.max(m, e.ts + (e.dur ?? 0)), 0);
  events.push({
    name: 'resumability_counters',
    cat: 'metric',
    ph: 'C',
    ts: maxTs,
    pid: 1,
    tid: TRACE_TID.COUNTERS,
    args: {
      bakedLoaded: Boolean(raw.bakedLoaded),
      viewsBeforeHermes: num(raw.viewsBeforeHermes) ?? 0,
      viewsCreatedOnAdopt: num(raw.viewsCreatedOnAdopt) ?? 0,
      viewsCreatedOnIdleAdopt: num(raw.viewsCreatedOnIdleAdopt) ?? 0,
      bundleBytes: num(raw.bundleBytes) ?? 0,
      chunksLoadedOnBoot: num(raw.chunksLoadedOnBoot) ?? 0,
      chunksLoadedAfterIdle: num(raw.chunksLoadedAfterIdle) ?? 0,
      chunksLoadedAfterTap: num(raw.chunksLoadedAfterTap) ?? 0,
      chunksLoaded: Array.isArray(raw.chunksLoaded) ? raw.chunksLoaded : [],
      tapHandled: Boolean(raw.tapHandled),
      ...(raw.secondInteractionMs !== undefined ? { secondInteractionMs: num(raw.secondInteractionMs) } : {}),
      ...(raw.earlyTapCaptured !== undefined ? { earlyTapCaptured: Boolean(raw.earlyTapCaptured) } : {}),
    },
  });

  events.sort((a, b) => (a.ph === 'M' ? -1 : 0) - (b.ph === 'M' ? -1 : 0) || a.ts - b.ts);

  return {
    schemaVersion: 1,
    displayTimeUnit: 'ms',
    metadata: {
      schemaVersion: 1,
      format: 'bakenative-trace-v1',
      section: ctx.section,
      workload: ctx.workload,
      armId: ctx.armId,
      armName: ctx.armName,
      shortName: ctx.shortName,
      platform: 'headless',
      recordedAt: ctx.recordedAt ?? new Date().toISOString(),
      ...(ctx.commitSha ? { commitSha: ctx.commitSha } : {}),
      traceSource: 'headless',
      ...(ctx.trialIndex !== undefined ? { trialIndex: ctx.trialIndex } : {}),
      ...(ctx.renderer ? { renderer: ctx.renderer } : {}),
      ...(ctx.resumableMode ? { resumableMode: ctx.resumableMode } : {}),
    },
    traceEvents: events,
  };
}

/**
 * Reconstruct a canonical trace from an already-recorded summary row in `latest.json`
 * (used when preserving measurements from a device not attached during a partial run).
 * Provenance is explicitly tagged `traceSource: 'reconstructed'`.
 */
export function buildReconstructedTrace(row: Record<string, any>, ctx: TraceBuildContext): BenchmarkTrace {
  const events: TraceEvent[] = [
    ...createThreadMetadataEvents(ctx.shortName),
    { name: 'process_start', cat: 'lifecycle', ph: 'i', ts: 0, pid: 1, tid: TRACE_TID.MAIN, s: 'p' },
  ];

  if (ctx.section === 'A') {
    events.push({
      name: 'scroll_window',
      cat: 'window',
      ph: 'X',
      ts: msToUs(1200),
      dur: msToUs(8000),
      pid: 1,
      tid: TRACE_TID.WINDOW,
      args: {
        ...windowMetrics('scroll_window', row, ctx),
        ...(num(row.drops16) !== undefined ? { drops16: num(row.drops16) } : {}),
        ...(num(row.memBeforeHermesMb) !== undefined ? { memBeforeHermesMb: num(row.memBeforeHermesMb) } : {}),
      },
    });
  } else if (ctx.section === 'B') {
    events.push({
      name: 'balls_window',
      cat: 'window',
      ph: 'X',
      ts: msToUs(2000),
      dur: msToUs(8000),
      pid: 1,
      tid: TRACE_TID.WINDOW,
      args: {
        count: ctx.ballCount ?? num(row.sustainedBalls),
        ...windowMetrics('balls_window', row, ctx),
        ...(num(row.rafPerSec) !== undefined ? { rafPerSec: num(row.rafPerSec) } : {}),
        ...(num(row.renderedBalls) !== undefined ? { renderedBalls: num(row.renderedBalls) } : {}),
        ...(num(row.movedBalls) !== undefined ? { movedBalls: num(row.movedBalls) } : {}),
        ...(row.stalledJs ? { stalledJs: true } : {}),
      },
    });
  } else if (ctx.section === 'C') {
    const didLoadMs = num(row.didLoadMs);
    const firstContentMs = measured(row.firstContentMs, 'first_content.firstContentMs', ctx);
    const interactiveMs = num(row.interactiveMs);
    const firstCommitMatch = typeof row.notes === 'string' ? row.notes.match(/firstCommit\s+([\d.]+)\s*ms/i) : null;
    const firstCommitMs = firstCommitMatch ? Number(firstCommitMatch[1]) : undefined;

    if (didLoadMs !== undefined && didLoadMs > 0) {
      events.push({
        name: 'native_init',
        cat: 'lifecycle',
        ph: 'X',
        ts: 0,
        dur: msToUs(didLoadMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
      });
    }
    if (firstCommitMs !== undefined && firstCommitMs > 0) {
      events.push({
        name: 'snapshot_decode_commit',
        cat: 'baked',
        ph: 'X',
        ts: msToUs(Math.max(0, firstContentMs - firstCommitMs)),
        dur: msToUs(firstCommitMs),
        pid: 1,
        tid: TRACE_TID.MAIN,
      });
    }
    events.push({
      name: 'first_content',
      cat: 'render',
      ph: 'i',
      ts: msToUs(firstContentMs),
      pid: 1,
      tid: TRACE_TID.MAIN,
      s: 'p',
      args: {
        matchedViews: num(row.matchedViews) ?? 0,
        totalViews: num(row.totalViews) ?? 0,
        loadedImages: num(row.loadedImages) ?? 0,
        ...(didLoadMs !== undefined ? { didLoadMs } : {}),
        ...(num(row.amStartMs) !== undefined ? { amStartMs: num(row.amStartMs) } : {}),
        ...(num(row.memAtFirstMb) !== undefined ? { memAtFirstMb: num(row.memAtFirstMb) } : {}),
      },
    });
    if (interactiveMs !== undefined && interactiveMs > 0) {
      const hydDur = Math.max(0, interactiveMs - firstContentMs);
      if (hydDur > 0) {
        events.push({
          name: 'boot_eval',
          cat: 'hermes',
          ph: 'X',
          ts: msToUs(firstContentMs),
          dur: msToUs(hydDur),
          pid: 1,
          tid: TRACE_TID.JS,
        });
      }
      events.push({
        name: 'js_ready',
        cat: 'hermes',
        ph: 'i',
        ts: msToUs(interactiveMs),
        pid: 1,
        tid: TRACE_TID.JS,
        s: 'p',
      });
    }
  }

  return {
    schemaVersion: 1,
    displayTimeUnit: 'ms',
    metadata: {
      schemaVersion: 1,
      format: 'bakenative-trace-v1',
      section: ctx.section,
      workload: ctx.workload,
      armId: ctx.armId,
      armName: ctx.armName,
      shortName: ctx.shortName,
      platform: ctx.platform,
      ...(ctx.deviceKey ? { deviceKey: ctx.deviceKey } : {}),
      ...(ctx.deviceName ? { deviceName: ctx.deviceName } : {}),
      ...(ctx.model ? { model: ctx.model } : {}),
      ...(ctx.os ? { os: ctx.os } : {}),
      ...(ctx.refreshHz !== undefined ? { refreshHz: ctx.refreshHz } : {}),
      recordedAt: ctx.recordedAt ?? new Date().toISOString(),
      ...(ctx.commitSha ? { commitSha: ctx.commitSha } : {}),
      traceSource: 'reconstructed',
      ...(ctx.ballCount !== undefined ? { ballCount: ctx.ballCount } : {}),
    },
    traceEvents: events,
  };
}

// ---------------------------------------------------------------------------
// Trace-first metric derivation (EVERY benchmark section derives from Trace!)
// ---------------------------------------------------------------------------

export function deriveCoinListRunFromTrace(trace: BenchmarkTrace): CoinListRunMetrics {
  const win = findEvent(trace.traceEvents, 'scroll_window');
  if (!win?.args) {
    throw new Error(`Trace for ${trace.metadata.shortName} is missing scroll_window event`);
  }
  const jsReady = findEvent(trace.traceEvents, 'js_ready');
  const a = win.args;
  const drops16 = num(a.drops16);
  const memBeforeHermesMb = num(a.memBeforeHermesMb ?? jsReady?.args?.memBeforeHermesMb);
  const viewsCreatedOnAdopt = num(a.viewsCreatedOnAdopt ?? jsReady?.args?.viewsCreatedOnAdopt);
  return {
    ...windowMetrics('scroll_window', a, trace.metadata),
    ...(drops16 !== undefined ? { drops16 } : {}),
    ...(memBeforeHermesMb !== undefined ? { memBeforeHermesMb } : {}),
    ...(viewsCreatedOnAdopt !== undefined ? { viewsCreatedOnAdopt } : {}),
  };
}

export function deriveBallsTrialFromTrace(
  trace: BenchmarkTrace,
  count: number,
  targetFps: number,
  isAndroid = trace.metadata.platform === 'android',
): BallsTrialMetrics {
  const win = findEvent(trace.traceEvents, 'balls_window');
  if (!win?.args) {
    throw new Error(`Trace for ${trace.metadata.shortName} (${count} balls) is missing balls_window event`);
  }
  const jsReady = findEvent(trace.traceEvents, 'js_ready');
  const a = win.args;
  const metrics = windowMetrics('balls_window', a, trace.metadata);
  const rateText = typeof a.rateText === 'string' ? a.rateText : '';
  const rafPerSec = num(a.rafPerSec);
  const renderedBalls = num(a.renderedBalls);
  const movedBalls = num(a.movedBalls);
  const thermalState = num(a.thermalState);
  const viewsCreatedOnAdopt = num(a.viewsCreatedOnAdopt ?? jsReady?.args?.viewsCreatedOnAdopt);
  const rateBadgeStalled = /—\s*rAF/i.test(rateText) && rafPerSec === undefined;
  const motionStalled = movedBalls !== undefined && movedBalls < Math.floor(count * 0.5);
  const stalledJs =
    Boolean(a.stalledJs) ||
    (rafPerSec !== undefined && rafPerSec < 10) ||
    rateBadgeStalled ||
    motionStalled ||
    (isAndroid && rafPerSec === undefined);

  const baseRow = {
    id: trace.metadata.armId,
    name: trace.metadata.armName,
    shortName: trace.metadata.shortName,
    fps: round2(metrics.fps),
    ...(rafPerSec !== undefined ? { rafPerSec } : {}),
    ...(stalledJs ? { stalledJs: true } : {}),
    ...(renderedBalls !== undefined ? { renderedBalls } : {}),
    ...(movedBalls !== undefined ? { movedBalls } : {}),
    p50Ms: round2(metrics.p50Ms),
    p95Ms: round2(metrics.p95Ms),
    p99Ms: round2(metrics.p99Ms),
    drops25: Math.round(metrics.drops25),
    cpuMsPerSec: round2(metrics.cpuMsPerSec),
    memEndMb: round2(metrics.memEndMb),
    ...(thermalState !== undefined ? { thermalState } : {}),
    ...(viewsCreatedOnAdopt !== undefined ? { viewsCreatedOnAdopt } : {}),
  };

  return {
    ...baseRow,
    sustained: isBallCountSustained(baseRow, count, targetFps),
  };
}

export function deriveColdStartTrialFromTrace(trace: BenchmarkTrace): ColdStartTrialMetrics {
  const fc = findEvent(trace.traceEvents, 'first_content');
  if (!fc) {
    throw new Error(`Trace for ${trace.metadata.shortName} is missing first_content event`);
  }
  const nativeInit = findEvent(trace.traceEvents, 'native_init');
  const firstLayout = findEvent(trace.traceEvents, 'first_layout');
  const bakedCommit = findEvent(trace.traceEvents, 'snapshot_decode_commit');
  const hermesInit = findEvent(trace.traceEvents, 'hermes_init');
  const bootEval = findEvent(trace.traceEvents, 'boot_eval');
  const jsReady = findEvent(trace.traceEvents, 'js_ready');

  const committedMs = round2(usToMs(fc.ts));
  const jsReadyMs = jsReady ? round2(usToMs(jsReady.ts)) : undefined;
  const didLoadMs = nativeInit?.dur !== undefined ? round2(usToMs(nativeInit.dur)) : num(fc.args?.didLoadMs);
  const firstLaidOutMs = firstLayout ? round2(usToMs(firstLayout.ts)) : undefined;
  const firstCommitMs =
    bakedCommit?.dur !== undefined ? round3(usToMs(bakedCommit.dur)) : num(jsReady?.args?.firstCommitMs);
  const hermesCreateMs = hermesInit?.dur !== undefined ? round3(usToMs(hermesInit.dur)) : undefined;
  const evalMs = bootEval?.dur !== undefined ? round3(usToMs(bootEval.dur)) : undefined;
  const memBeforeHermesMb = num(jsReady?.args?.memBeforeHermesMb);
  const viewsCreatedOnAdopt = num(jsReady?.args?.viewsCreatedOnAdopt);

  return {
    committedMs,
    ...(jsReadyMs !== undefined && jsReadyMs > 0 ? { jsReadyMs } : {}),
    ...(didLoadMs !== undefined ? { didLoadMs } : {}),
    ...(firstLaidOutMs !== undefined ? { firstLaidOutMs } : {}),
    ...(num(fc.args?.amStartMs) !== undefined ? { amStartMs: num(fc.args?.amStartMs) } : {}),
    memMb: round2(measured(fc.args?.memAtFirstMb, 'first_content.memAtFirstMb', trace.metadata)),
    ...(memBeforeHermesMb !== undefined ? { memBeforeHermesMb } : {}),
    matchedViews: Math.round(num(fc.args?.matchedViews) ?? 0),
    totalViews: Math.round(num(fc.args?.totalViews ?? fc.args?.matchedViews) ?? 0),
    loadedImages: Math.round(num(fc.args?.loadedImages) ?? 0),
    ...(firstCommitMs !== undefined ? { firstCommitMs } : {}),
    ...(hermesCreateMs !== undefined ? { hermesCreateMs } : {}),
    ...(evalMs !== undefined ? { evalMs } : {}),
    ...(viewsCreatedOnAdopt !== undefined ? { viewsCreatedOnAdopt } : {}),
  };
}

export function deriveFirstInteractionTrialFromTrace(trace: BenchmarkTrace): FirstInteractionTrialMetrics {
  const fc = findEvent(trace.traceEvents, 'first_content');
  const input = findEvent(trace.traceEvents, 'first_user_input');
  const presented = findEvent(trace.traceEvents, 'first_interaction_presented');
  const dropped = findEvent(trace.traceEvents, 'first_interaction_dropped');
  const queued = findEvent(trace.traceEvents, 'event_queued');
  const jsReady = findEvent(trace.traceEvents, 'js_ready');
  const secondInput = findEvent(trace.traceEvents, 'second_user_input');
  const secondPresented = findEvent(trace.traceEvents, 'second_interaction_presented');

  const firstContentMs = round2(
    fc ? usToMs(fc.ts) : measured(presented?.args?.firstContentMs, 'first_content.firstContentMs', trace.metadata),
  );
  const firstInputMs = round2(input ? usToMs(input.ts) : (num(presented?.args?.firstInputMs) ?? firstContentMs));
  const tapDelayMs = Math.round(
    num(
      input?.args?.tapDelayMs ?? presented?.args?.tapDelayMs ?? dropped?.args?.tapDelayMs ?? trace.metadata.tapDelayMs,
    ) ?? Math.max(0, firstInputMs - firstContentMs),
  );
  const earlyTapCaptured =
    bool(presented?.args?.earlyTapCaptured) ?? (presented !== undefined && dropped === undefined);
  const firstSuccessfulInteractionMs = presented ? round2(usToMs(presented.ts)) : 0;
  const firstTapLatencyMs = presented
    ? round2(num(presented.args?.firstTapLatencyMs) ?? Math.max(0, firstSuccessfulInteractionMs - firstInputMs))
    : 0;
  const eventQueuedBeforeJs =
    Boolean(queued) ||
    Boolean(bool(presented?.args?.eventQueuedBeforeJs)) ||
    (jsReady !== undefined && input !== undefined && input.ts < jsReady.ts && earlyTapCaptured);

  const secondTapLatencyMs =
    num(secondPresented?.args?.secondTapLatencyMs ?? presented?.args?.secondTapLatencyMs) ??
    (secondInput && secondPresented ? round2(Math.max(0, usToMs(secondPresented.ts - secondInput.ts))) : undefined);

  const memMb = num(presented?.args?.memMb ?? fc?.args?.memAtFirstMb);
  const viewsCreatedOnAdopt = num(jsReady?.args?.viewsCreatedOnAdopt);

  return {
    tapDelayMs,
    firstContentMs,
    firstInputMs,
    firstSuccessfulInteractionMs,
    firstTapLatencyMs,
    earlyTapCaptured,
    eventQueuedBeforeJs,
    ...(jsReady ? { jsReadyMs: round2(usToMs(jsReady.ts)) } : {}),
    ...(secondTapLatencyMs !== undefined ? { secondTapLatencyMs: round2(secondTapLatencyMs) } : {}),
    ...(memMb !== undefined ? { memMb: round2(memMb) } : {}),
    ...(viewsCreatedOnAdopt !== undefined ? { viewsCreatedOnAdopt } : {}),
  };
}

export function deriveResumabilityTrialFromTrace(trace: BenchmarkTrace): ResumabilityTrialMetrics {
  const baked = findEvent(trace.traceEvents, 'snapshot_decode_commit');
  const hermes = findEvent(trace.traceEvents, 'hermes_init');
  const bootEval = findEvent(trace.traceEvents, 'boot_eval');
  const adopt = findEvent(trace.traceEvents, 'adopt_commit');
  const jsReady = findEvent(trace.traceEvents, 'js_ready');
  const idleWake = findEvent(trace.traceEvents, 'idle_wake');
  const firstInput = findEvent(trace.traceEvents, 'first_user_input');
  const firstPresented = findEvent(trace.traceEvents, 'first_interaction_presented');
  const handlerExec = findEvent(trace.traceEvents, 'handler_exec');
  const secondInput = findEvent(trace.traceEvents, 'second_user_input');
  const secondPresented = findEvent(trace.traceEvents, 'second_interaction_presented');
  const counters = findEvent(trace.traceEvents, 'resumability_counters')?.args ?? {};

  const bakedCommitMs = baked?.dur !== undefined ? round3(usToMs(baked.dur)) : 0;
  const hermesInitMs = hermes?.dur !== undefined ? round3(usToMs(hermes.dur)) : 0;
  const evalBundleMs = bootEval?.dur !== undefined ? round3(usToMs(bootEval.dur)) : 0;
  const postCommitMs = adopt?.dur !== undefined ? round3(usToMs(adopt.dur)) : 0;
  const jsReadyMs = num(jsReady?.args?.jsReadyMs) ?? round3(hermesInitMs + evalBundleMs + postCommitMs);
  const idleWakeMs = idleWake?.dur !== undefined ? round3(usToMs(idleWake.dur)) : 0;

  let interactionMs = 0;
  if (firstInput && firstPresented && firstPresented.ts >= firstInput.ts) {
    interactionMs = round3(usToMs(firstPresented.ts - firstInput.ts));
  } else if (handlerExec?.dur !== undefined) {
    interactionMs = round3(usToMs(handlerExec.dur));
  } else if (num(firstPresented?.args?.interactionMs) !== undefined) {
    interactionMs = round3(num(firstPresented?.args?.interactionMs)!);
  }

  let secondInteractionMs: number | undefined;
  if (secondInput && secondPresented && secondPresented.ts >= secondInput.ts) {
    secondInteractionMs = round3(usToMs(secondPresented.ts - secondInput.ts));
  } else if (num(counters.secondInteractionMs) !== undefined) {
    secondInteractionMs = round3(num(counters.secondInteractionMs)!);
  }

  const chunkEvents = findEvents(trace.traceEvents, 'qrl_chunk_load');
  const chunksLoaded = Array.isArray(counters.chunksLoaded)
    ? (counters.chunksLoaded as string[])
    : chunkEvents.map((e) => String(e.args?.chunk ?? '')).filter(Boolean);

  return {
    bakedLoaded: bool(counters.bakedLoaded ?? baked?.args?.bakedLoaded) ?? false,
    viewsCreatedOnAdopt: Math.round(num(counters.viewsCreatedOnAdopt ?? jsReady?.args?.viewsCreatedOnAdopt) ?? -1),
    viewsCreatedOnIdleAdopt: Math.round(
      num(counters.viewsCreatedOnIdleAdopt ?? idleWake?.args?.viewsCreatedOnIdleAdopt) ?? 0,
    ),
    bakedCommitMs,
    hermesInitMs,
    evalBundleMs,
    postCommitMs,
    jsReadyMs,
    idleWakeMs,
    interactionMs,
    ...(secondInteractionMs !== undefined ? { secondInteractionMs } : {}),
    tapHandled: bool(counters.tapHandled ?? firstPresented?.args?.tapHandled) ?? false,
    ...(counters.earlyTapCaptured !== undefined ? { earlyTapCaptured: Boolean(counters.earlyTapCaptured) } : {}),
    chunksLoadedOnBoot: Math.round(num(counters.chunksLoadedOnBoot ?? jsReady?.args?.chunksLoadedOnBoot) ?? 0),
    chunksLoadedAfterIdle: Math.round(
      num(counters.chunksLoadedAfterIdle ?? idleWake?.args?.chunksLoadedAfterIdle) ?? 0,
    ),
    chunksLoadedAfterTap: Math.round(num(counters.chunksLoadedAfterTap) ?? chunksLoaded.length),
    chunksLoaded,
    bundleBytes: Math.round(num(counters.bundleBytes ?? bootEval?.args?.bundleBytes) ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Summary extraction, median trial selection, persistence & trace diffing
// ---------------------------------------------------------------------------

export function extractTraceSummary(trace: BenchmarkTrace, traceFile?: string): TraceSummary {
  const spans: TraceSpanSummary[] = [];
  const milestones: Record<string, number> = {};
  const counters: Record<string, number> = {};

  for (const ev of trace.traceEvents) {
    if (ev.ph === 'M' || ev.name === 'process_start') continue;
    if (ev.ph === 'C' && ev.args) {
      for (const [k, v] of Object.entries(ev.args)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          counters[k] = round3(v);
        }
      }
      continue;
    }
    if (ev.ph === 'X') {
      const startMs = round3(usToMs(ev.ts));
      const durMs = round3(usToMs(ev.dur ?? 0));
      spans.push({
        name: ev.name,
        label: SPAN_LABELS[ev.name] ?? ev.name,
        cat: ev.cat,
        startMs,
        durMs,
        endMs: round3(startMs + durMs),
        kind: 'span',
      });
    } else if (ev.ph === 'i') {
      const atMs = round3(usToMs(ev.ts));
      milestones[ev.name] = atMs;
      if (TIMELINE_ORDER.includes(ev.name)) {
        spans.push({
          name: ev.name,
          label: SPAN_LABELS[ev.name] ?? ev.name,
          cat: ev.cat,
          startMs: atMs,
          durMs: 0,
          endMs: atMs,
          kind: 'milestone',
        });
      }
    }
  }

  spans.sort((a, b) => a.startMs - b.startMs || TIMELINE_ORDER.indexOf(a.name) - TIMELINE_ORDER.indexOf(b.name));
  const totalMs = round3(
    spans.reduce((m, s) => Math.max(m, s.endMs), 0) || Object.values(milestones).reduce((m, v) => Math.max(m, v), 0),
  );

  return {
    traceSource: trace.metadata.traceSource,
    ...(traceFile ? { traceFile } : {}),
    totalMs,
    spans,
    milestones,
    ...(Object.keys(counters).length > 0 ? { counters } : {}),
  };
}

/** Pick the representative trial trace whose key value is closest to the median. */
export function pickMedianTrace(
  traces: readonly BenchmarkTrace[],
  keyFn: (t: BenchmarkTrace) => number,
): BenchmarkTrace {
  if (traces.length === 0) throw new Error('pickMedianTrace requires at least one trace');
  const pairs = traces.map((trace) => ({ trace, value: keyFn(trace) })).sort((a, b) => a.value - b.value);
  return pairs[Math.floor(pairs.length / 2)]!.trace;
}

export function traceSlug(parts: Array<string | number | undefined | null>): string {
  return parts
    .filter((p): p is string | number => p !== undefined && p !== null && String(p).trim() !== '')
    .map((p) =>
      String(p)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, ''),
    )
    .filter(Boolean)
    .join('-');
}

export function writeTraceFile(filePath: string, trace: BenchmarkTrace): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(trace, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, filePath);
}

export function readTraceFile(filePath: string): BenchmarkTrace {
  return JSON.parse(readFileSync(filePath, 'utf8')) as BenchmarkTrace;
}

export function compareTraces(before: BenchmarkTrace, after: BenchmarkTrace): TraceDiffReport {
  const bSum = extractTraceSummary(before);
  const aSum = extractTraceSummary(after);

  const spanMap = (sum: TraceSummary) => {
    const out = new Map<string, number>();
    for (const s of sum.spans) {
      if (s.kind !== 'span') continue;
      out.set(s.name, round3((out.get(s.name) ?? 0) + s.durMs));
    }
    return out;
  };

  const bSpans = spanMap(bSum);
  const aSpans = spanMap(aSum);
  const allSpanNames = [...new Set([...bSpans.keys(), ...aSpans.keys()])];
  const spans: TraceDiffEntry[] = allSpanNames.map((name) => {
    const bv = bSpans.get(name) ?? 0;
    const av = aSpans.get(name) ?? 0;
    const delta = round3(av - bv);
    const deltaPct = bv > 0 ? round2(((av - bv) / bv) * 100) : null;
    return {
      name,
      label: SPAN_LABELS[name] ?? name,
      kind: 'span',
      before: bv,
      after: av,
      delta,
      deltaPct,
      unit: 'ms',
    };
  });

  const allMilestones = [...new Set([...Object.keys(bSum.milestones), ...Object.keys(aSum.milestones)])];
  const milestones: TraceDiffEntry[] = allMilestones.map((name) => {
    const bv = bSum.milestones[name] ?? 0;
    const av = aSum.milestones[name] ?? 0;
    const delta = round3(av - bv);
    const deltaPct = bv > 0 ? round2(((av - bv) / bv) * 100) : null;
    return {
      name,
      label: SPAN_LABELS[name] ?? name,
      kind: 'milestone',
      before: bv,
      after: av,
      delta,
      deltaPct,
      unit: 'ms',
    };
  });

  const allCounters = [...new Set([...Object.keys(bSum.counters ?? {}), ...Object.keys(aSum.counters ?? {})])];
  const counters: TraceDiffEntry[] = allCounters.map((name) => {
    const bv = bSum.counters?.[name] ?? 0;
    const av = aSum.counters?.[name] ?? 0;
    const delta = round3(av - bv);
    const deltaPct = bv > 0 ? round2(((av - bv) / bv) * 100) : null;
    return {
      name,
      label: name,
      kind: 'counter',
      before: bv,
      after: av,
      delta,
      deltaPct,
      unit: name.endsWith('Bytes') ? 'B' : name.endsWith('Mb') ? 'MB' : '',
    };
  });

  return {
    beforeLabel: `${before.metadata.shortName} (${before.metadata.commitSha?.slice(0, 8) ?? before.metadata.recordedAt.slice(0, 10)})`,
    afterLabel: `${after.metadata.shortName} (${after.metadata.commitSha?.slice(0, 8) ?? after.metadata.recordedAt.slice(0, 10)})`,
    spans,
    milestones,
    counters,
  };
}

export function formatTraceDiffMarkdown(diff: TraceDiffReport): string {
  const fmtEntry = (e: TraceDiffEntry) => {
    const sign = e.delta > 0 ? '+' : '';
    const pct = e.deltaPct !== null ? ` (${sign}${e.deltaPct.toFixed(1)}%)` : '';
    const unit = e.unit ? ` ${e.unit}` : '';
    return `| ${e.label} | ${e.before}${unit} | ${e.after}${unit} | ${sign}${e.delta}${unit}${pct} |`;
  };
  const lines = [`### Trace Diff: ${diff.beforeLabel} → ${diff.afterLabel}`, ''];
  if (diff.milestones.length) {
    lines.push('#### Milestones', '| Event | Before | After | Delta |', '| --- | ---: | ---: | ---: |');
    lines.push(...diff.milestones.map(fmtEntry), '');
  }
  if (diff.spans.length) {
    lines.push('#### Phase Durations', '| Phase | Before | After | Delta |', '| --- | ---: | ---: | ---: |');
    lines.push(...diff.spans.map(fmtEntry), '');
  }
  if (diff.counters.length) {
    lines.push('#### Counters', '| Metric | Before | After | Delta |', '| --- | ---: | ---: | ---: |');
    lines.push(...diff.counters.map(fmtEntry), '');
  }
  return lines.join('\n');
}
