import type { Locator, Screen } from 'e2e';
import { expect, test, vi } from 'vitest';
import { hold } from './hold.ts';
import { PLATFORMS } from './platform.ts';

test.each(PLATFORMS)('%s holds the press for the given time', async (platform) => {
  const longPress = vi.fn(async () => {});
  const swipe = vi.fn(async () => {});
  const target = { longPress, boundingBox: async () => ({ x: 10, y: 20, width: 100, height: 40 }) };
  await hold({ swipe } as unknown as Screen, platform, target as unknown as Locator, 300);
  if (platform === 'macos' || platform === 'windows') {
    expect(swipe.mock.calls).toEqual([[{ from: { x: 60, y: 40 }, to: { x: 60, y: 40 }, duration: 300 }]]);
    expect(longPress).not.toHaveBeenCalled();
  } else {
    expect(longPress.mock.calls).toEqual([[{ duration: 300 }]]);
    expect(swipe).not.toHaveBeenCalled();
  }
});
