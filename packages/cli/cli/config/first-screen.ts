import type { BakeFirstScreen } from '../../src/config.ts';
import { type FailFn, TARGETS } from './types.ts';

const PLATFORMS: readonly string[] = TARGETS.filter((target) => target !== 'web');

/** `firstScreen` in bake.config.ts, for the app or one screen: 'empty', or 'empty' for the platforms named. */
export function parseFirstScreen(value: unknown, label: string, at: string, fail: FailFn): BakeFirstScreen | undefined {
  if (value === undefined || value === 'empty') return value;
  const byPlatform = value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
  if (!byPlatform.length)
    fail(at, `${label} must be 'empty', { android: 'empty' } or left out, not ${JSON.stringify(value)}`);
  for (const [platform, setting] of byPlatform) {
    if (!PLATFORMS.includes(platform))
      fail(at, `${label}: ${platform} is not a platform with a first screen; use ${PLATFORMS.join(', ')}`);
    if (setting !== 'empty')
      fail(at, `${label}.${platform} must be 'empty' or left out, not ${JSON.stringify(setting)}`);
  }
  return value as BakeFirstScreen;
}
