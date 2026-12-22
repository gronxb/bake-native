import type { FirstFrame } from '@bake-native/testing/first-frame';

/**
 * Why a run on iOS or Android gives no time, or null. The tapped row is highlighted before the new
 * screen comes, so content in the first changed frame (0 ms) means that the highlight was not seen.
 * Not for macOS: its test list has no pressed state, and 0 ms is a normal result there.
 */
export function runFault(run: Pick<FirstFrame, 'tapFrame' | 'contentFrame'>): string | null {
  if (run.tapFrame < 0) return 'no tap seen';
  if (run.contentFrame < 0) return 'no content seen';
  return run.contentFrame === run.tapFrame ? 'start not seen' : null;
}
