import type { ControlLayer, Env } from './types.ts';

/**
 * Workers of a run: E2E_WORKERS, else as many as the mobile devices the control layer names (one
 * worker each), else one. It cannot depend on `--target`: workers reload the config without the
 * main process's arguments, and both must compute the same config. Desktop engines cap
 * themselves at one worker.
 */
export function workerCount(env: Env, control: Pick<ControlLayer, 'ios' | 'android'>): number {
  const given = Number(env.E2E_WORKERS);
  if (Number.isFinite(given) && given >= 1) return given;
  return Math.max(1, control.ios.pool, control.android.pool);
}
