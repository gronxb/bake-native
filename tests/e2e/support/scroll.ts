// Scrolls the page until a target shows. On a phone, agent-device's directional scroll swipes the
// scroll view it picks, which on a page with a horizontal list near the top (shadcn's breadcrumb)
// is that list: 39 px sideways, and the page never moves. So on iOS and Android each step is a
// finger swipe between two points down the middle of the screen, the page's own scroll. The web
// and the desktop hosts keep the runner's scrollUntilVisible, which scrolls their viewport.
import type { Locator } from 'e2e';
import { atRest } from './at-rest.ts';

export type ScrollDirection = 'up' | 'down' | 'left' | 'right';
type Point = { x: `${number}%`; y: `${number}%` };

/**
 * The finger's path for one step that scrolls the content `direction` (`'down'` reveals what is
 * below, so the finger moves up). 40% of the screen, centred, so the step never carries a target
 * past the screen between two checks.
 */
export function pageSwipe(direction: ScrollDirection): { from: Point; to: Point } {
  const near = '70%';
  const far = '30%';
  switch (direction) {
    case 'down':
      return { from: { x: '50%', y: near }, to: { x: '50%', y: far } };
    case 'up':
      return { from: { x: '50%', y: far }, to: { x: '50%', y: near } };
    case 'right':
      return { from: { x: near, y: '50%' }, to: { x: far, y: '50%' } };
    case 'left':
      return { from: { x: far, y: '50%' }, to: { x: near, y: '50%' } };
  }
}

/** What the helper uses of the runner's screen. */
export interface ScrollScreen {
  swipe(options: { from: Point; to: Point; duration: number }): Promise<unknown>;
  scrollUntilVisible(target: Locator, options: { direction: ScrollDirection; timeout: number }): Promise<void>;
}

/** A slow drag: it moves the page by about its own length and leaves little or no fling behind. */
export const PAGE_SWIPE_MS = 600;

/**
 * Scrolls the page `direction` until `target` is visible, within `timeout` ms. `touch`: the
 * target is a phone (`isMobile(platform)`), whose page is swiped at points; otherwise the runner
 * scrolls the viewport. After a swipe it also waits until the target stands still: a tap on content
 * that still coasts only stops it. Throws when the target does not show, naming it and the number
 * of swipes.
 */
export async function scrollPageUntilVisible(
  screen: ScrollScreen,
  touch: boolean,
  target: Pick<Locator, 'isVisible' | 'boundingBox'> & { toString(): string },
  { direction = 'down', timeout = 30000 }: { direction?: ScrollDirection; timeout?: number } = {},
  now: () => number = Date.now,
): Promise<void> {
  if (!touch) {
    await screen.scrollUntilVisible(target as Locator, { direction, timeout });
    return;
  }
  const deadline = now() + timeout;
  let swipes = 0;
  for (;;) {
    if (await target.isVisible()) {
      if (swipes > 0) await atRest(target);
      return;
    }
    if (now() >= deadline) {
      throw new Error(
        `${String(target)} did not become visible after ${swipes} page swipes ${direction} (${timeout} ms)`,
      );
    }
    await screen.swipe({ ...pageSwipe(direction), duration: PAGE_SWIPE_MS });
    swipes++;
  }
}
