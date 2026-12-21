import type { Env } from './types.ts';

// The scheduler uses the engine's cap even if --workers overrides the suite default.
export function singleSimulator<T extends { engine: object }>(target: T) {
  return { ...target, engine: { ...target.engine, workers: 1 } };
}

export function simulatorRun(env: Env, argv: readonly string[], main: boolean, selected: boolean): boolean {
  return main && selected && argv.includes('run') && env.E2E_IOS_PHYSICAL !== '1';
}

type Release = () => void;

/** A busy host waits outside the test and launch budgets. Only contention is retryable. */
export async function waitForHost(
  tryLock: () => Release | undefined,
  wait: () => Promise<void>,
  announce: () => void,
): Promise<Release> {
  let announced = false;
  for (;;) {
    const release = tryLock();
    if (release) return release;
    if (!announced) announce();
    announced = true;
    await wait();
  }
}

/** Register release after setup's own exit hooks, so simulator cleanup still owns the host. */
export async function startSimulatorRun(
  acquire: () => Promise<Release>,
  setup: () => void,
  onExit: (release: Release) => void,
): Promise<void> {
  const release = await acquire();
  let registered = false;
  try {
    setup();
    onExit(release);
    registered = true;
  } finally {
    if (!registered) release();
  }
}
