import { isBallCountSustained } from './ranking.ts';
import type { BallsTrialMetrics } from './trace.ts';

export function median(values: number[]): number {
  if (values.length === 0) throw new Error('median of no values');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * A metric an arm may not have (Nitro UI reports no moved balls), read from all its trials: every
 * trial has it, or none. A median over the trials that happen to have it hides the lost ones.
 */
export function everyOrNone(values: readonly (number | undefined)[], label: string): number[] {
  const present = values.filter((v): v is number => v !== undefined);
  if (present.length > 0 && present.length < values.length)
    throw new Error(`${label} is missing in ${values.length - present.length} of ${values.length} trials`);
  return present;
}

export type BallTrial = Omit<BallsTrialMetrics, 'thermalState' | 'viewsCreatedOnAdopt'>;

/** The median row of the trials that share the majority verdict. */
export function aggregateBallTrials(
  trials: readonly BallTrial[],
  count: number,
  refreshHz: number,
  majority: number,
): BallTrial {
  if (trials.length === 1) return trials[0]!;
  const sustained = trials.filter((t) => t.sustained).length >= majority;
  const matching = trials.filter((t) => t.sustained === sustained);
  const sample = matching.length > 0 ? matching : trials;
  const base = sample[0]!;
  const label = (field: string) => `${base.shortName} (${count} balls) ${field}`;
  // Checked over all trials, not only the majority: a lost value is an error either way.
  const rendered = everyOrNone(
    trials.map((t) => t.renderedBalls),
    label('renderedBalls'),
  );
  const moved = everyOrNone(
    trials.map((t) => t.movedBalls),
    label('movedBalls'),
  );
  // A stalled trial has no animation rate to show. That is a rate of 0 (ballEffectiveRate), not a lost value.
  const showsRate = sample.some((t) => t.rafPerSec !== undefined);
  everyOrNone(
    trials.filter((t) => !t.stalledJs).map((t) => t.rafPerSec),
    label('rafPerSec'),
  );
  const middle = (value: (trial: BallTrial) => number) => median(sample.map(value));
  const combined = {
    id: base.id,
    name: base.name,
    shortName: base.shortName,
    fps: round2(middle((t) => t.fps)),
    ...(showsRate ? { rafPerSec: Math.round(middle((t) => t.rafPerSec ?? 0)) } : {}),
    ...(sample.every((t) => t.stalledJs) ? { stalledJs: true } : {}),
    ...(rendered.length > 0 ? { renderedBalls: Math.round(middle((t) => t.renderedBalls!)) } : {}),
    ...(moved.length > 0 ? { movedBalls: Math.round(middle((t) => t.movedBalls!)) } : {}),
    p50Ms: round2(middle((t) => t.p50Ms)),
    p95Ms: round2(middle((t) => t.p95Ms)),
    p99Ms: round2(middle((t) => t.p99Ms)),
    drops25: Math.round(middle((t) => t.drops25)),
    cpuMsPerSec: round2(middle((t) => t.cpuMsPerSec)),
    memEndMb: round2(middle((t) => t.memEndMb)),
  };
  // Preserve the majority verdict even if rounded medians straddle the threshold.
  return { ...combined, sustained: sustained && isBallCountSustained(combined, count, refreshHz) };
}
