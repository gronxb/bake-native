import { expect } from 'e2e';
import type { App, Screen } from 'e2e';
import { expectDialogScrim, expectSheet, panelOf, shot } from './scrim-coverage';
import type { Box } from './scrim-coverage';
import { atRest } from './support/at-rest.ts';
import { scrollPageUntilVisible } from './support/scroll.ts';

// One modal scenario on any target (platform/<feature>/modal-scrim.e2e.ts, platform/popover-backdrop):
// open the modal, check its scrim (and a sheet's background) against the screen's edges and
// corners in pixels, scroll on the scrim, and check the same again: a fixed scrim does not move
// with the page behind it (scrim-coverage.ts).

export type Modal = {
  kind: 'dialog' | 'sheet';
  /** The button that opens it, and the way the page scrolls to bring it on screen. */
  opener: string;
  reveal: 'up' | 'down';
  /** A text only the open modal shows. */
  title: string;
  /** Opened from the command palette instead (`opener` opens the palette and names its field,
   *  this is the command's label): the opener is on a tab the iOS accessibility tree does not
   *  show. */
  command?: string;
};

type Size = { width: number; height: number };
/** A drag or wheel scroll attempt on the scrim, at (x, y0) moving to (x, y1), in tap points. */
export type Scroll = (screen: Screen, x: number, y0: number, y1: number) => Promise<void>;

const settle = () => new Promise((r) => setTimeout(r, 900));

/** A finger drag on the touch targets: the page under an unlocked scrim scrolls. */
export const drag: Scroll = (screen, x, y0, y1) =>
  screen.swipe({ from: { x, y: y0 }, to: { x, y: y1 }, duration: 400 });

/** Wheel notches on web: the web engine's path swipe is a mouse drag, whose release on the scrim
 *  is a click that closes the modal (scenarios/shadcn/modal-scroll-lock.e2e.ts). */
export const wheel: Scroll = async (screen) => {
  await screen.swipe({ direction: 'up' });
  await settle();
  await screen.swipe({ direction: 'up' });
};

async function check(app: App, screen: Screen, size: Size, m: Modal, label: string) {
  const s = await shot(app, label, size);
  if (m.kind === 'dialog') {
    expectDialogScrim(s, label);
    return undefined;
  }
  const panel = panelOf(s);
  expectSheet(s, panel, label);
  return panel;
}

/** Opens `m`, checks it, scrolls on its scrim and checks it again. `size`: the screen in tap
 *  points (`device.viewport()` after any rotation, or the web viewport). */
export async function scrimStaysOverTheScreen(
  app: App,
  screen: Screen,
  size: Size,
  m: Modal,
  scroll: Scroll,
  label: string,
) {
  const button = screen.getByRole('button', m.opener).first();
  // A finger drag means a phone: there the page is swiped at points (support/scroll.ts).
  await scrollPageUntilVisible(screen, scroll === drag, button, { direction: m.reveal });
  if (scroll === drag) {
    // Wait for UIScrollView deceleration to finish (not a fixed pause): on iOS a tap while the
    // scroll view is still decelerating stops the scroll instead of pressing the button.
    const box = await atRest(button);
    // A finger press at the opener's center. agent-device refuses a press on the located button in
    // iOS landscape as "covered" by an element whose frame does not overlap it (the row above it,
    // at the frame the screenshot draws it); a press at a point is its documented way past that
    // check, and is the same press.
    await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  } else {
    await settle();
    await button.tap();
  }
  if (m.command) {
    // Typed into the palette's field and run with Enter (its first match): in landscape the
    // keyboard covers the list.
    await settle();
    const field = screen.getByRole('textbox', m.opener).first();
    await field.fill(m.command);
    await field.press('Enter');
  }
  await screen.getByText(m.title).first().waitFor();
  await settle();
  const panel: Box | undefined = await check(app, screen, size, m, `${label}, open`);
  // On the scrim, at the screen's left edge (in landscape: in the safe area, which the scrim is
  // carried through): beside a dialog, or above a full-width sheet.
  const { height: h } = size;
  const [y0, y1] = panel && panel.x < 2 ? [panel.y - 10, Math.max(h * 0.18, panel.y - 260)] : [h * 0.8, h * 0.3];
  await scroll(screen, 8, y0, y1);
  await settle();
  await expect(screen.getByText(m.title).first(), `${label}: the scroll leaves the modal open`).toBeVisible();
  await check(app, screen, size, m, `${label}, after a scroll on the scrim`);
}
