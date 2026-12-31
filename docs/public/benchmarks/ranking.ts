/** One row of `measurements.json`. Which optional metrics exist depends on the section and the arm. */
interface Arm {
  id?: string;
  name?: string;
  shortName?: string;
  traceSummary?: { traceSource: string; traceFile?: string };
}
interface FrameWindow {
  fps?: number;
  p50Ms?: number;
  p95Ms?: number;
  p99Ms?: number;
  drops16?: number;
  drops25?: number;
  cpuMsPerSec?: number;
  memEndMb?: number;
}
export interface CoinRow extends Arm, FrameWindow {
  memBeforeHermesMb?: number;
  rawRuns?: FrameWindow[];
  /** Older rows measured the two scroll directions apart. */
  fpsDown?: number;
  fpsUp?: number;
  gaps16Down?: number;
  gaps16Up?: number;
  cpuDown?: number;
  cpuUp?: number;
  pssMb?: number;
}
export interface BallRow extends Arm, FrameWindow {
  rafPerSec?: number;
  stalledJs?: boolean;
  sustained?: boolean;
  renderedBalls?: number;
  movedBalls?: number;
  asyncJsNote?: boolean;
}
export interface BallCapacity {
  sustainedBalls: number;
  minTestedBalls: number;
  maxTestedBalls: number;
  firstFailedBalls: number | null;
  reachedCeiling: boolean;
  nextRate?: number;
  nextCpuMsPerSec?: number;
  sustainedAtCount: number;
}
export interface ColdStartRow extends Arm {
  firstContentMs?: number;
  minMs?: number;
  maxMs?: number;
  runs?: number[];
  interactiveMs?: number;
  apkSizeMb?: number;
  notes?: string;
  amStartMs?: number;
  memAtFirstMb?: number;
}
interface Taps {
  firstContentMs?: number;
  jsReadyMs?: number;
  earlyTapSuccessRate?: number;
  preHermesQueuedRate?: number;
  firstSuccessfulInteractionMs?: number | null;
  firstTapLatencyMs?: number | null;
  secondTapLatencyMs?: number;
  traceSummary?: Arm['traceSummary'];
}
export interface InteractionRow extends Arm, Taps {
  interactionRuns?: number[];
  memAtFirstMb?: number;
  memEndMb?: number;
  byDelay?: Array<Taps & { tapDelayMs: number }>;
}
export interface ResumabilityRow extends Arm {
  loadedChunksBytes?: number;
  bootHbcBytes?: number;
  median?: { jsReadyMs?: number; interactionMs?: number };
}
export interface BenchDevice {
  platform: string;
  name?: string;
  refreshHz?: number;
  A?: { coinlist20hz?: CoinRow[] };
  B?: { ballsRef?: Record<string, BallRow[]> };
  C?: { norrow?: ColdStartRow[] };
}
type ComparedRow = CoinRow & BallRow & ColdStartRow & Partial<BallCapacity>;

/**
 * Sort CoinList 20 Hz arms (#1 -> #N):
 * Arms at or above `targetFps - 1` (e.g. >= 59 FPS on 60 Hz, >= 89 FPS on 90 Hz) share the
 * smooth FPS tier and are ranked by lower App CPU, then lower memory, then fewer >25 ms drops.
 * Smooth-tier arms always rank ahead of slower arms; below the tier, higher FPS wins first.
 */
export function rankCoinList<T extends CoinRow>(rows: readonly T[], targetFps = 60) {
  for (const row of rows) validateFrames(row, true);
  const smoothFloor = targetFps - 1;
  return [...rows].sort((a, b) => {
    const fpsA = a.fps ?? a.fpsDown ?? 0;
    const fpsB = b.fps ?? b.fpsDown ?? 0;
    const smoothA = fpsA >= smoothFloor;
    const smoothB = fpsB >= smoothFloor;
    if (smoothA !== smoothB) return smoothA ? -1 : 1;
    if (!smoothA && Math.abs(fpsA - fpsB) > 0.6) return fpsB - fpsA;

    const cpuA = a.cpuMsPerSec ?? a.cpuDown ?? 99999;
    const cpuB = b.cpuMsPerSec ?? b.cpuDown ?? 99999;
    if (cpuA !== cpuB) return cpuA - cpuB;

    const memA = a.memEndMb ?? a.pssMb ?? 99999;
    const memB = b.memEndMb ?? b.pssMb ?? 99999;
    if (memA !== memB) return memA - memB;

    const dropA = a.drops25 ?? a.gaps16Down ?? 9999;
    const dropB = b.drops25 ?? b.gaps16Down ?? 9999;
    if (dropA !== dropB) return dropA - dropB;

    return fpsB - fpsA;
  });
}

function validateFrames(row: (CoinRow & BallRow) | null | undefined, coin = false) {
  if (!row) throw new Error('Missing benchmark row');
  const fps = coin ? (row.fps ?? row.fpsDown) : row.fps;
  const drops = coin ? (row.drops25 ?? row.gaps16Down) : row.drops25;
  // A stalled arm may have no frame rate: that is its result ("not sustained"), not a lost value.
  const stalled = !coin && row.stalledJs === true;
  if (!Number.isFinite(fps) && !(stalled && fps === undefined)) throw new Error('Invalid benchmark fps');
  if (!Number.isFinite(drops) && !(stalled && drops === undefined)) throw new Error('Invalid benchmark drops25');
  for (const key of ['rafPerSec', 'renderedBalls', 'movedBalls', 'cpuMsPerSec', 'cpuDown'] as const) {
    if (key in row && !Number.isFinite(row[key])) throw new Error('Invalid benchmark ' + key);
  }
}

/** Effective on-screen animation cadence for a Bouncing Balls row (rAF/s when available, 0 when stalled). */
export function ballEffectiveRate(r: BallRow | null | undefined): number {
  if (!r) return 0;
  if (r.stalledJs) return r.rafPerSec ?? 0;
  if (typeof r.rafPerSec === 'number') return r.rafPerSec;
  return r.fps ?? 0;
}

/** True when native render telemetry (if present) confirms all expected balls were mounted and moved. */
export function isBallRenderValid(r: BallRow | null | undefined, count: number): boolean {
  if (!r) return false;
  if (typeof r.renderedBalls === 'number' && r.renderedBalls < Math.floor(count * 0.98)) return false;
  if (typeof r.movedBalls === 'number' && r.movedBalls < Math.floor(count * 0.95)) return false;
  return true;
}

/** True when a framework sustained smooth, verified rendering at `count` balls on a `targetFps` Hz display. */
export function isBallCountSustained(r: BallRow, count: number, targetFps = 60): boolean {
  validateFrames(r);
  // A failed majority can still have passing medians when different trials miss different thresholds.
  if (r.stalledJs || r.sustained === false) return false;
  if (!isBallRenderValid(r, count)) return false;
  const smoothFloor = targetFps - 3.5;
  const animRate = ballEffectiveRate(r);
  const displayFps = typeof r.fps === 'number' ? r.fps : animRate;
  if (animRate < smoothFloor || displayFps < smoothFloor) return false;
  const maxDrops = Math.max(5, Math.ceil(targetFps * 0.08));
  if ((r.drops25 ?? 0) > maxDrops) return false;
  return true;
}

/** Sort Bouncing Balls arms (#1 -> #N) at a given ball count: verified smooth cadence first, then fewer drops and lowest CPU. */
export function rankBalls<T extends BallRow>(rows: readonly T[], targetFps = 60, expectedCount?: number) {
  for (const row of rows) validateFrames(row);
  const smoothFloor = targetFps - 3.5;
  const passes = (r: BallRow) =>
    expectedCount != null
      ? isBallCountSustained(r, expectedCount, targetFps)
      : !r.stalledJs && ballEffectiveRate(r) >= smoothFloor;
  return [...rows].sort((a, b) => {
    const aPass = passes(a) ? 0 : 1;
    const bPass = passes(b) ? 0 : 1;
    if (aPass !== bPass) return aPass - bPass;
    const aRate = ballEffectiveRate(a);
    const bRate = ballEffectiveRate(b);
    if (aPass === 1 && Math.abs(aRate - bRate) > 1.0) {
      return bRate - aRate;
    }
    const dropA = a.drops25 ?? Infinity;
    const dropB = b.drops25 ?? Infinity;
    if (dropA !== dropB) return dropA - dropB;
    return (a.cpuMsPerSec ?? 99999) - (b.cpuMsPerSec ?? 99999);
  });
}

/**
 * Summarize and rank Bouncing Balls arms (#1 -> #N) by highest sustained ball count
 * (verified rendered & moving balls within 3.5 FPS of `targetFps`, <= ~1% >25 ms drops).
 */
export function rankBallsCapacity<T extends BallRow>(
  ballsRef: Record<string, readonly T[]> | null | undefined,
  targetFps = 60,
): Array<T & BallCapacity> {
  const counts = Object.keys(ballsRef ?? {})
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (counts.length === 0) return [];

  const arms = new Map<string | undefined, Arm & { entries: Array<{ count: number; row: T }> }>();
  for (const count of counts) {
    for (const row of ballsRef?.[String(count)] ?? []) {
      validateFrames(row);
      const key = row.id ?? row.shortName;
      const arm = arms.get(key) ?? { id: row.id, name: row.name, shortName: row.shortName, entries: [] };
      arms.set(key, arm);
      arm.entries.push({ count, row });
    }
  }

  const summaries: Array<T & BallCapacity> = [];
  for (const arm of arms.values()) {
    arm.entries.sort((a, b) => a.count - b.count);
    let sustainedBalls = 0;
    let rowAtSustained: T | null = null;
    for (const { count, row } of arm.entries) {
      if (isBallCountSustained(row, count, targetFps)) {
        sustainedBalls = count;
        rowAtSustained = row;
      }
    }
    const nextEntry =
      arm.entries.find(({ count, row }) => count > sustainedBalls && !isBallCountSustained(row, count, targetFps)) ??
      null;
    const firstEntry = arm.entries[0]!;
    const lastEntry = arm.entries[arm.entries.length - 1]!;
    const rep = rowAtSustained ?? firstEntry.row;
    const reachedCeiling = sustainedBalls === 0 || nextEntry !== null;

    summaries.push({
      ...rep,
      id: arm.id,
      name: arm.name ?? rep.name,
      shortName: arm.shortName ?? rep.shortName,
      sustainedBalls,
      minTestedBalls: firstEntry.count,
      maxTestedBalls: lastEntry.count,
      firstFailedBalls: nextEntry ? nextEntry.count : null,
      reachedCeiling,
      nextRate: nextEntry ? ballEffectiveRate(nextEntry.row) : undefined,
      nextCpuMsPerSec: nextEntry?.row?.cpuMsPerSec,
      sustainedAtCount: sustainedBalls > 0 ? sustainedBalls : firstEntry.count,
    });
  }

  return summaries.sort((a, b) => {
    if (a.sustainedBalls !== b.sustainedBalls) return b.sustainedBalls - a.sustainedBalls;
    if (
      a.firstFailedBalls != null &&
      a.firstFailedBalls === b.firstFailedBalls &&
      a.nextRate != null &&
      b.nextRate != null &&
      Math.abs(a.nextRate - b.nextRate) > 1.0
    ) {
      return b.nextRate - a.nextRate;
    }
    if (a.sustainedBalls === 0) {
      const aRate = ballEffectiveRate(a);
      const bRate = ballEffectiveRate(b);
      if (Math.abs(aRate - bRate) > 1.0) return bRate - aRate;
    }
    const dropA = a.drops25 ?? Infinity;
    const dropB = b.drops25 ?? Infinity;
    if (dropA !== dropB) return dropA - dropB;
    return (a.cpuMsPerSec ?? 99999) - (b.cpuMsPerSec ?? 99999);
  });
}

/** Pick the ball count for the 4-way side-by-side recording: the #1 framework's sustained ball count. */
export function recommendedBallsVideoCount(
  ballsRef: Record<string, readonly BallRow[]> | null | undefined,
  targetFps = 60,
): number | undefined {
  const [best] = rankBallsCapacity(ballsRef, targetFps);
  return best && (best.sustainedBalls > 0 ? best.sustainedBalls : best.minTestedBalls);
}

/** Sort Cold Start arms (#1 -> #N): fastest Process Birth -> First Filled Content (ms), tie-break by lower mem. */
export function rankColdStart<T extends ColdStartRow>(rows: readonly T[]) {
  return [...rows].sort((a, b) => {
    const tA = a.firstContentMs ?? a.amStartMs ?? 99999;
    const tB = b.firstContentMs ?? b.amStartMs ?? 99999;
    if (tA !== tB) return tA - tB;
    return (a.memAtFirstMb ?? 99999) - (b.memAtFirstMb ?? 99999);
  });
}

/** Sort First Interaction arms (#1 -> #N): higher early-tap capture rate, then fastest first successful interaction. */
export function rankFirstInteraction<T extends InteractionRow>(rows: readonly T[]) {
  return [...rows].sort((a, b) => {
    const rateA = a.earlyTapSuccessRate ?? 0;
    const rateB = b.earlyTapSuccessRate ?? 0;
    if (rateA !== rateB) return rateB - rateA;
    const tA = a.firstSuccessfulInteractionMs ?? 99999;
    const tB = b.firstSuccessfulInteractionMs ?? 99999;
    if (tA !== tB) return tA - tB;
    const latA = a.firstTapLatencyMs ?? 99999;
    const latB = b.firstTapLatencyMs ?? 99999;
    if (latA !== latB) return latA - latB;
    return (a.secondTapLatencyMs ?? 99999) - (b.secondTapLatencyMs ?? 99999);
  });
}

/** Sort Resumability arms (#1 -> #N): smallest JS-ready dead-zone, then smallest loaded bytecode, then fastest tap. */
export function rankResumability<T extends ResumabilityRow>(arms: readonly T[]) {
  return [...arms].sort((a, b) => {
    const deadA = a.median?.jsReadyMs ?? 99999;
    const deadB = b.median?.jsReadyMs ?? 99999;
    if (deadA !== deadB) return deadA - deadB;
    const bytesA = a.loadedChunksBytes ?? a.bootHbcBytes ?? 99999999;
    const bytesB = b.loadedChunksBytes ?? b.bootHbcBytes ?? 99999999;
    if (bytesA !== bytesB) return bytesA - bytesB;
    return (a.median?.interactionMs ?? 99999) - (b.median?.interactionMs ?? 99999);
  });
}

/** Six comparable cases, in workload order. Section B ranks by highest sustained ball count. */
export function benchmarkCases(data: { devices?: Record<string, BenchDevice> }) {
  const devices = Object.entries(data.devices ?? {}).sort(
    ([keyA, a], [keyB, b]) =>
      Number(a.platform !== 'ios') - Number(b.platform !== 'ios') || (a.name ?? keyA).localeCompare(b.name ?? keyB),
  );
  return (['A', 'B', 'C'] as const).flatMap((section) =>
    devices.flatMap(([deviceKey, device]) => {
      const ranked =
        section === 'A'
          ? rankCoinList(device.A?.coinlist20hz ?? [], device.refreshHz)
          : section === 'B'
            ? rankBallsCapacity(device.B?.ballsRef, device.refreshHz)
            : rankColdStart(device.C?.norrow ?? []);
      const count = section === 'B' ? recommendedBallsVideoCount(device.B?.ballsRef, device.refreshHz) : undefined;
      return ranked.length ? [{ section, deviceKey, device, count, ranked }] : [];
    }),
  );
}

const isNumber = (value: number | undefined): value is number => Number.isFinite(value);

/** Close labels describe a metric gap. They do not change the overall order. */
export function comparisonGap(
  section: string,
  platform: string,
  a: ComparedRow | null | undefined,
  b: ComparedRow | null | undefined,
  targetFps = 60,
) {
  if (!a || !b) return null;
  if (section === 'A' && isNumber(a.fps) && isNumber(b.fps)) {
    const smoothFloor = targetFps - 1;
    if (a.fps >= smoothFloor && b.fps >= smoothFloor && isNumber(a.cpuMsPerSec) && isNumber(b.cpuMsPerSec)) {
      return {
        metric: 'App CPU',
        a: a.cpuMsPerSec,
        b: b.cpuMsPerSec,
        unit: 'ms/s',
        digits: 1,
        close: Math.abs(a.cpuMsPerSec - b.cpuMsPerSec) <= Math.min(a.cpuMsPerSec, b.cpuMsPerSec) * 0.05,
      };
    }
    const close =
      Math.abs(a.fps - b.fps) <= 0.6 && a.drops25 != null && b.drops25 != null && Math.abs(a.drops25 - b.drops25) <= 1;
    return { metric: 'Scroll FPS', a: a.fps, b: b.fps, unit: 'FPS', digits: 2, close };
  }
  if (section === 'B' && typeof a.sustainedBalls === 'number' && typeof b.sustainedBalls === 'number') {
    return {
      metric: 'Sustained balls',
      a: a.sustainedBalls,
      b: b.sustainedBalls,
      unit: 'balls',
      digits: 0,
      close: a.sustainedBalls === b.sustainedBalls,
    };
  }
  if (section === 'B' && platform === 'android' && isNumber(a.rafPerSec) && isNumber(b.rafPerSec)) {
    return {
      metric: 'Animation rate',
      a: a.rafPerSec,
      b: b.rafPerSec,
      unit: 'rAF/s',
      digits: 0,
      close: Math.abs(a.rafPerSec - b.rafPerSec) <= 2,
    };
  }
  if (section === 'B' && platform === 'ios' && isNumber(a.cpuMsPerSec) && isNumber(b.cpuMsPerSec)) {
    return {
      metric: 'App CPU',
      a: a.cpuMsPerSec,
      b: b.cpuMsPerSec,
      unit: 'ms/s',
      digits: 0,
      close: Math.abs(a.cpuMsPerSec - b.cpuMsPerSec) <= Math.min(a.cpuMsPerSec, b.cpuMsPerSec) * 0.05,
    };
  }
  if (section === 'C' && isNumber(a.firstContentMs) && isNumber(b.firstContentMs)) {
    return {
      metric: 'First content',
      a: a.firstContentMs,
      b: b.firstContentMs,
      unit: 'ms',
      digits: 1,
      close:
        Math.abs(a.firstContentMs - b.firstContentMs) <=
        Math.min(10, Math.min(a.firstContentMs, b.firstContentMs) * 0.1),
    };
  }
  return null;
}
