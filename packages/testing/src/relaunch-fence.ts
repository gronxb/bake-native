// agent-device 0.22.4 relaunches an Android app (`open --relaunch`) by `am force-stop`, then
// waits at most 2 s (a constant, no flag or env) for another activity to be resumed. Over the
// farm's adb tunnel each `dumpsys` probe can take most of that budget, so a close that did
// happen is reported as `Android app <pkg> remained foreground after close`
// (reason android-app-close-timeout, phase foreground). Only that failure is retried: the app was
// force-stopped already, so a second `open --relaunch` starts it from the same clean state. Any
// other failure, and the same failure on another command, is returned as it is.

/** What the bridge answers for one CLI command: agent-device's own result shape. */
export type CliOutcome = { ok: true; data: unknown } | { ok: false; error: any };

export const RELAUNCH_FENCE_ATTEMPTS = 3;

/** True for an `open --relaunch` request on Android. */
export function isAndroidRelaunch(platform: string, command: string, flags: Record<string, unknown> | undefined) {
  return platform === 'android' && command === 'open' && flags?.relaunch === true;
}

/** True when the outcome is agent-device's foreground fence timing out after the force-stop. */
export function isForegroundFenceTimeout(outcome: CliOutcome): boolean {
  if (outcome.ok !== false) return false;
  const error = outcome.error ?? {};
  const details = error.details ?? error;
  if (details.reason === 'android-app-close-timeout' && details.phase === 'foreground') return true;
  return /remained foreground after close/.test(String(error.message ?? ''));
}

/**
 * Runs `run` once, or, for an Android `open --relaunch`, up to `attempts` times while it fails
 * with the foreground fence timeout. `log` hears of each retry.
 */
export async function withRelaunchFenceRetry(
  request: { platform: string; command: string; flags?: Record<string, unknown> },
  run: () => Promise<CliOutcome>,
  { attempts = RELAUNCH_FENCE_ATTEMPTS, pauseMs = 500, log = (_line: string) => {} } = {},
): Promise<CliOutcome> {
  const retryable = isAndroidRelaunch(request.platform, request.command, request.flags);
  let outcome = await run();
  for (let attempt = 1; retryable && attempt < attempts && isForegroundFenceTimeout(outcome); attempt++) {
    log(
      `open --relaunch: ${outcome.ok === false ? outcome.error?.message : ''}; retrying (${attempt + 1}/${attempts})`,
    );
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    outcome = await run();
  }
  return outcome;
}
