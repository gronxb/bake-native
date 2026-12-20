import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile, MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';

// Drags on the fixed views of tests/sticky after the page scrolled: the level bar in the fixed
// footer and the pad on the left edge, both `touch-action: none`.
//
// - The core hit-tests a fixed view where it is on screen: the host reports the page's scroll
//   offset (`Scroll` with target NONE) before the touch, so the press lands on the bar and not on
//   whatever was under it at scroll 0.
// - `touch-action: none` keeps the touch: the page's scroll view does not pan for it (no
//   `pointercancel` halfway), so every move reaches the bar and the level follows the finger to
//   the end of the drag.
//
// The popover painted outside its 0-height anchor, on the same screen, is
// scenarios/catalog/brownfield-smoke.e2e.ts ("Sticky popover increments on tap").

const tags = scenarioTags('sticky');

test(
  'a fixed bar takes a drag after the page scrolled',
  {
    tags,
    ...only(
      ['ios', 'android', 'windows'],
      `the level bar measures itself with the native onLayout event, which a browser does not fire: in Chromium the bar follows no drag; ${MACOS_NO_POINTER_GESTURE}`,
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'sticky');
    const level = screen.getByTestId('level');
    await expect(level).toBeVisible();
    await expect(screen.getByText('Level 0')).toBeVisible();
    // The footer itself, where the tree has it (iOS reads only the bar inside it).
    const hasFooter = (await screen.getByTestId('footer').count()) > 0;
    const footer = hasFooter ? screen.getByTestId('footer') : level;
    const footerBefore = await footer.boundingBox();
    const rowBefore = await screen.getByText('Row A1').boundingBox();
    // A phone's screen has a height to pin the footer against, below it the home indicator.
    // The margins are CSS px; boxes and the viewport are in layout units (device pixels on
    // Android): the level bar is 200 CSS px wide.
    const unit = (await level.boundingBox()).width / 200;
    const pinnedToTheScreen = async (box: { y: number; height: number }) => {
      if (!isMobile(platform)) return;
      const viewport = await device!.viewport();
      const maxBottomMargin = (hasFooter ? 48 : 56) * unit;
      expect(box.y + box.height).toBeGreaterThanOrEqual(viewport.height - maxBottomMargin);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 2 * unit);
    };
    await pinnedToTheScreen(footerBefore);

    // Scroll the page well past the first screen (on iOS the large title collapses).
    for (let i = 0; i < 3; i++) await screen.swipe({ direction: 'down' });
    // Row A1 scrolled off (out of the accessibility tree) or at least well up.
    await expect
      .poll(async () => {
        const rows = screen.getByText('Row A1');
        return (await rows.count()) === 0 || (await rows.boundingBox()).y < rowBefore.y - 100 * unit;
      })
      .toBe(true);
    // The fixed footer stays pinned to the bottom of the viewport after scrolling.
    const footerAfter = await atRest(footer);
    expect(Math.abs(footerAfter.y - footerBefore.y)).toBeLessThanOrEqual(2);
    await pinnedToTheScreen(footerAfter);

    const bar = await level.boundingBox();
    const y = bar.y + bar.height / 2;
    // Left to right across the bar, with a small vertical wobble a finger has: 0.1 to 0.9 of it.
    await screen.swipe({
      from: { x: bar.x + bar.width * 0.1, y },
      to: { x: bar.x + bar.width * 0.9, y: y - 6 },
      duration: 600,
    });
    await expect(screen.getByText('Level 9')).toBeVisible();
    // A tap near the start sets it back (a press alone, no move).
    await screen.tapAt({ x: bar.x + bar.width * 0.2, y });
    await expect(screen.getByText('Level 2')).toBeVisible();
  },
);

// The edge swipe starts on the fixed pad at the left edge (`touch-action: none`): the pad gets
// the moves and the screen stays (BakeBackSwipeGuard holds the navigation controller's back swipes).
test(
  'a drag from the left edge on touch-action: none content is not a back swipe',
  {
    tags,
    ...only(['ios'], "starts UIKit's interactive back swipe at the screen's left edge, over the fixed pad"),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'sticky');
    await expect(screen.getByText('Edge', { exact: true })).toBeVisible();
    // From the left screen edge at mid height, as a touch the simulator reports as starting on the
    // edge; a coordinate swipe from x = 0 reaches no back swipe, not even on a UIKit screen.
    await device!.unstable_raw.client.interactions.gesture({ kind: 'swipe', preset: 'right-edge' });
    await expect(screen.getByText('Edge moved')).toBeVisible();
    // A screen that a back swipe took would be sliding away: the bar is at rest, on screen.
    await atRest(screen.getByTestId('level'));
    await expect(screen.getByTestId('level')).toBeVisible();
    await expect(screen.getByTestId('dev-settings'), 'the catalog under the screen stays away').toHaveCount(0);
  },
);
