type Signal = 'SIGINT' | 'SIGTERM';
interface Host {
  pid: number;
  prependListener(signal: Signal, listener: () => void): void;
  off(signal: Signal, listener: () => void): void;
  listenerCount(signal: Signal): number;
  kill(pid: number, signal: Signal): void;
}
type Setting = 'appearance' | 'content_size';
const sizes = new Set([
  'extra-small',
  'small',
  'medium',
  'large',
  'extra-large',
  'extra-extra-large',
  'extra-extra-extra-large',
  'accessibility-medium',
  'accessibility-large',
  'accessibility-extra-large',
  'accessibility-extra-extra-large',
  'accessibility-extra-extra-extra-large',
]);

/** A single cell owns its writes, even when flicker changes a setting twice. */
export async function withSimulatorSettings(
  simctl: (...args: string[]) => string,
  udid: string,
  run: (set: (key: Setting, value: string) => void) => Promise<void>,
  report: (failure?: Error) => void,
  host: Host = process,
) {
  const original = {
    appearance: simctl('ui', udid, 'appearance').trim(),
    content_size: simctl('ui', udid, 'content_size').trim(),
  };
  if (!['light', 'dark'].includes(original.appearance) || !sizes.has(original.content_size))
    throw new Error(`Unexpected simulator settings on ${udid}: ${JSON.stringify(original)}`);

  const changed = new Set<Setting>();
  let interrupted: Error | undefined;
  let relay: Signal | undefined;
  let wake!: () => void;
  const stopped = new Promise<void>((resolve) => (wake = resolve));
  const interrupt = (signal: Signal) => {
    if (interrupted) return;
    // Count existing once handlers before they remove themselves.
    if (host.listenerCount(signal) === 1) relay = signal;
    interrupted = new Error(`Interrupted by ${signal}`);
    wake();
  };
  const onInt = () => interrupt('SIGINT');
  const onTerm = () => interrupt('SIGTERM');
  const set = (key: Setting, value: string) => {
    if (interrupted) throw interrupted;
    // A synchronous command can mutate the simulator and then fail.
    changed.add(key);
    simctl('ui', udid, key, value);
    if (interrupted) throw interrupted;
  };
  const errors: unknown[] = [];
  function attempt(action: () => void) {
    try {
      action();
    } catch (error) {
      errors.push(error);
    }
  }
  host.prependListener('SIGINT', onInt);
  host.prependListener('SIGTERM', onTerm);
  try {
    try {
      simctl(
        'status_bar',
        udid,
        'override',
        '--time',
        '9:41',
        '--batteryState',
        'charged',
        '--batteryLevel',
        '100',
        '--cellularBars',
        '4',
        '--wifiBars',
        '3',
      );
      if (!interrupted) await Promise.race([run(set), stopped]);
    } catch (error) {
      errors.push(error);
    }
    const failure = errors.length ? errors[0] : interrupted;
    attempt(() =>
      report(failure === undefined ? undefined : failure instanceof Error ? failure : new Error(String(failure))),
    );
    for (const key of changed) attempt(() => simctl('ui', udid, key, original[key]));
    attempt(() => simctl('status_bar', udid, 'clear'));
  } finally {
    host.off('SIGINT', onInt);
    host.off('SIGTERM', onTerm);
    if (relay && !host.listenerCount(relay)) {
      for (const error of errors) if (error !== interrupted) console.error(error);
      host.kill(host.pid, relay);
    }
  }
  if (interrupted && !errors.includes(interrupted)) errors.unshift(interrupted);
  if (errors.length > 1) throw new AggregateError(errors, 'Simulator cell and cleanup failed');
  if (errors.length) throw errors[0];
}
