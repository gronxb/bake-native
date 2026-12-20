import { cssScale } from '../../support/css-box.ts';
import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile, isWeb, MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// A modal locks the page behind it (examples/shadcn): while a Dialog or a Sheet is open the page
// does not scroll under a scroll on its scrim, and a tap on the scrim closes it. The example locks
// the page as Radix does, `document.body.style.overflow = 'hidden'` (src/ui/scroll-lock.ts);
// Chromium stops the user's scrolling on an overflow-hidden body, and the native targets take
// body's overflow for the viewport (the core's Root record locks the page scroller).
//
// The page's position is the opener's: the button that opened the modal is where it was once the
// modal closed (a scroll of the page would have moved it). The scroll attempt is the platform's
// own: a finger drag on the scrim on a phone, the wheel over the modal in a browser and in a desktop
// window (a mouse drag does not scroll, and its release outside the modal is a click).

type Box = { x: number; y: number; width: number; height: number };

/** How long a page that is wrongly free takes to move under a scroll: the window a locked page is watched for. */
const SCROLL_WINDOW_MS = 900;
const scrollWindow = () => new Promise((resolve) => setTimeout(resolve, SCROLL_WINDOW_MS));

/** Tries to scroll the page from the scrim point. */
async function scrollAttempt(screen: Screen, platform: string, x: number, y: number) {
  if (isMobile(platform)) {
    // A finger drag down the scrim, ending at the scrim point (an unlocked page scrolls up under it:
    // the openers sit low on the page, which can be at its end).
    await screen.swipe({ from: { x, y: Math.max(10, y - 300) }, to: { x, y }, duration: 400 });
    return;
  }
  // The wheel over the modal (the viewport's center): two notches one way, one back.
  await screen.swipe({ direction: 'up' });
  await screen.swipe({ direction: 'up' });
  await screen.swipe({ direction: 'down' });
}

/**
 * Opens the modal from `opener` (scrolled into view), tries to scroll the page at a scrim point,
 * taps the scrim there, and checks the page did not move and the modal closed. `title` is a text
 * only the open modal shows; `scrimY(panel, opener)` picks the scrim point's y outside the panel (on
 * iOS the title's box is the whole panel: the modal is one element).
 */
async function lockedWhileOpen(
  screen: Screen,
  platform: string,
  unit: number,
  modal: {
    opener: string;
    title: string;
    x: number;
    scrimY: (panel: Box, opener: Box) => number;
    reveal: 'up' | 'down';
  },
) {
  const button = screen.getByRole('button', modal.opener).first();
  const title = screen.getByText(modal.title).first();
  // A phone lists what is on screen and a desktop window reads what is off it as hidden, which no
  // role query matches, so the page scrolls until the opener shows. A browser lists the whole page:
  // there the opener itself is brought into the viewport.
  if (!isWeb(platform)) {
    await scrollPageUntilVisible(screen, isMobile(platform), button, { direction: modal.reveal, timeout: 60000 });
  } else await button.scrollIntoView();
  const before = await atRest(button);
  await button.tap();
  await expect(title).toBeVisible();
  // The panel's box. On iOS the title's box is the whole panel (the modal is one element). On
  // Android the title text is its own node, and the panel is the group it names
  // (aria-labelledby): 80 px above the text is still inside the Sheet there.
  const panel = await atRest(platform === 'android' ? screen.getByRole('group', modal.title).first() : title);
  // Where the page is with the modal open (the tap brought the opener on screen first). iOS keeps
  // the page out of the accessibility tree while the modal is open: there the opener is measured
  // once it closed, against where it was before the tap.
  const behind = (await button.isVisible()) ? await button.boundingBox() : null;
  const y = modal.scrimY(panel, behind ?? before);
  await scrollAttempt(screen, platform, modal.x, y);
  await scrollWindow();
  await expect(title, 'the scroll attempt leaves it open').toBeVisible();
  if (behind) {
    const now = await atRest(button);
    expect(
      Math.abs(now.y - behind.y),
      `the page behind did not scroll while open (${behind.y}, then ${now.y})`,
    ).toBeLessThanOrEqual(2);
  }
  await screen.tapAt({ x: modal.x, y });
  await expect(title, 'a tap on the scrim closes it').toBeHidden();
  await expect(button, 'the opener is still on screen (the page behind did not scroll)').toBeVisible({ timeout: 3000 });
  const after = await atRest(button);
  const base = behind ?? before;
  expect(
    Math.abs(after.y - base.y),
    `the page behind did not scroll (opener at ${base.y}, then ${after.y})`,
  ).toBeLessThanOrEqual(2);
  // Closed, the lock is gone: the same scroll moves the page. Off screen (scrolled away) counts as moved.
  await scrollAttempt(screen, platform, modal.x, y);
  await expect
    .poll(
      async () => {
        const free = (await button.isVisible()) ? await button.boundingBox() : null;
        return !free || Math.abs(free.y - after.y) / unit > 20;
      },
      { timeout: 5000, message: `the page scrolls again once it closed (opener was at ${after.y})` },
    )
    .toBe(true);
}

test(
  "a modal's scrim does not scroll the page behind it, and a tap there closes it",
  {
    tags: scenarioTags('shadcn'),
    timeout: 240000,
    ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'shadcn');
    const unit = await cssScale(platform, device);
    // The Dialog: centered, 1 rem from the sides; the scrim's left margin, at the opener's height (on
    // screen), low enough for the drag.
    await lockedWhileOpen(screen, platform, unit, {
      opener: 'Invite people',
      title: 'Invite to Acme',
      x: 6,
      scrimY: (_panel, opener) => Math.max(opener.y, 320),
      reveal: 'down',
    });
    // The bottom Sheet: the scrim above its panel.
    await lockedWhileOpen(screen, platform, unit, {
      opener: 'Review seat change',
      title: 'Change seats',
      x: 40,
      scrimY: (panel) => panel.y - 80,
      reveal: 'up',
    });
  },
);
