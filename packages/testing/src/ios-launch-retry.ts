// agent-device 0.22.4 launches an iOS simulator app (`open`) through `xcrun simctl`, which it
// stops after 15 s (a constant, no flag or env). With three simulators and their runners busy on
// one Mac, a launch now and then takes longer, and `open` fails with `xcrun timed out after
// 15000ms` before the app has had a chance to start. Only that failure of an iOS `open` is retried,
// and only once: a crash or a missing app fails differently, and a launch that times out twice is
// returned as it is.

import type { CliOutcome } from './relaunch-fence.ts';

/** True for an `open` request on iOS. */
export function isIosOpen(platform: string, command: string) {
  return platform === 'ios' && command === 'open';
}

/** True when the outcome is agent-device's xcrun call running out of its time. */
export function isXcrunLaunchTimeout(outcome: CliOutcome): boolean {
  if (outcome.ok !== false) return false;
  const error = outcome.error ?? {};
  return /\bxcrun timed out after \d+ ?ms\b/.test(String(error.message ?? error));
}

/** Runs `run` once, or, for an iOS `open` that fails with the xcrun timeout, once more. */
export async function withIosLaunchRetry(
  request: { platform: string; command: string },
  run: () => Promise<CliOutcome>,
  { log = (_line: string) => {} } = {},
): Promise<CliOutcome> {
  const outcome = await run();
  if (!isIosOpen(request.platform, request.command) || !isXcrunLaunchTimeout(outcome)) return outcome;
  log(`open: ${outcome.ok === false ? outcome.error?.message : ''}; retrying once`);
  return run();
}
