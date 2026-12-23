import type { FirstFrame } from '@bake-native/testing/first-frame';

/**
 * Why a run on iOS or Android gives no time, or null. The tap shows before the new screen comes (iOS:
 * the row's highlight, Android: tap-mark.ts), so content in the same frame (0 ms) means that it was
 * not seen.
 * Not for macOS: its test list has no pressed state, and 0 ms is a normal result there.
 */
export function runFault(run: Pick<FirstFrame, 'tapFrame' | 'contentFrame'>): string | null {
  if (run.tapFrame < 0) return 'no tap seen';
  if (run.contentFrame < 0) return 'no content seen';
  return run.contentFrame === run.tapFrame ? 'start not seen' : null;
}
