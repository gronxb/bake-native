type StopSignal = 'SIGINT' | 'SIGTERM';
interface Signals {
  pid: number;
  prependListener(signal: StopSignal, callback: () => void): void;
  off(signal: StopSignal, callback: () => void): void;
  listenerCount(signal: StopSignal): number;
  kill(pid: number, signal: StopSignal): void;
}
type Host = { stop(): Promise<unknown>; resetDisplay(): Promise<void> };

/** Hide crash and ANR dialogs only for the lifetime of the parity worker. */
export async function withHiddenErrorDialogs(
  adb: { shell(command: string): Promise<string> },
  host: Host,
  use: () => Promise<void>,
  signals: Signals = process,
): Promise<void> {
  let signal: { name: StopSignal; unhandled: boolean } | undefined;
  let wake!: () => void;
  const interrupted = new Promise<void>((resolve) => (wake = resolve));
  const interrupt = (name: StopSignal) => {
    // Run first so a once listener still counts before it removes itself.
    // Only the first signal decides whether to resume default termination.
    signal ??= { name, unhandled: signals.listenerCount(name) === 1 };
    wake();
  };
  const onInt = () => interrupt('SIGINT');
  const onTerm = () => interrupt('SIGTERM');
  signals.prependListener('SIGINT', onInt);
  signals.prependListener('SIGTERM', onTerm);

  const errors: unknown[] = [];
  let restore: string | undefined;
  try {
    try {
      const before = await adb.shell('settings get global hide_error_dialogs');
      if (before !== '0' && before !== '1' && before !== 'null')
        throw new Error(`Unexpected hide_error_dialogs value: ${JSON.stringify(before)}`);
      if (!signal && before !== '1') {
        restore =
          before === 'null' ? 'settings delete global hide_error_dialogs' : 'settings put global hide_error_dialogs 0';
        // Even an interrupted write can take effect. Wait for it before starting the one teardown.
        await adb.shell('settings put global hide_error_dialogs 1');
      }
      if (!signal) await Promise.race([use(), interrupted]);
    } catch (error) {
      errors.push(error);
    }

    try {
      await host.stop();
    } catch {
      // The app may already be gone. Still restore both device settings.
    }
    if (restore) {
      try {
        await adb.shell(restore);
      } catch (cause) {
        errors.push(new Error('Failed to restore hide_error_dialogs', { cause }));
      }
    }
    try {
      await host.resetDisplay();
    } catch (error) {
      errors.push(error);
    }
  } finally {
    signals.off('SIGINT', onInt);
    signals.off('SIGTERM', onTerm);
    if (signal?.unhandled && signals.listenerCount(signal.name) === 0) {
      for (const error of errors) console.error(error);
      signals.kill(signals.pid, signal.name);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Android parity worker and cleanup failed');
}
