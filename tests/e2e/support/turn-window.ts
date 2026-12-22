import type { Fixtures } from '../scenarios.ts';
import { isMobile, isWeb } from './platform.ts';
import { VIEWPORT } from './viewport.ts';

export type WindowShape = 'portrait' | 'landscape';

type Turnable = {
  platform: string;
  device?: Pick<NonNullable<Fixtures['device']>, 'setOrientation'>;
  browser?: Pick<NonNullable<Fixtures['browser']>, 'setViewport'>;
};

/** Gives the running app's window the other shape: a phone is rotated, a browser's viewport resized. */
export async function turnWindow({ platform, device, browser }: Turnable, shape: WindowShape): Promise<void> {
  if (isMobile(platform)) {
    if (!device) throw new Error(`turnWindow: the device fixture is required on ${platform}`);
    return device.setOrientation(shape === 'portrait' ? 'portrait' : 'landscape-left');
  }
  if (isWeb(platform)) {
    if (!browser) throw new Error('turnWindow: the browser fixture is required on web');
    const { width, height } = VIEWPORT;
    return browser.setViewport(shape === 'portrait' ? { width, height } : { width: height, height: width });
  }
  // Fail closed: the desktop engines (packages/testing/src/macos, windows) have no window resize.
  throw new Error(`turnWindow: the ${platform} engine cannot resize the app window`);
}
