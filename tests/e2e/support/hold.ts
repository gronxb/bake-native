import type { Locator, Screen } from 'e2e';
import { atRest } from './at-rest.ts';
import { isDesktop } from './platform.ts';

/**
 * Holds a press on `target` for `duration` ms: a finger on iOS and Android, a button of the mouse on web
 * and desktop. A desktop engine refuses `longPress`, because a mouse has none. There a swipe from the
 * middle of the box to the same point keeps the button down for that time.
 */
export async function hold(screen: Screen, platform: string, target: Locator, duration: number) {
  if (!isDesktop(platform)) return target.longPress({ duration });
  const { x, y, width, height } = await atRest(target);
  const point = { x: x + width / 2, y: y + height / 2 };
  await screen.swipe({ from: point, to: point, duration });
}
