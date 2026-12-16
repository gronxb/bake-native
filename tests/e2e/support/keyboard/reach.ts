import type { Locator, Screen } from 'e2e';
import { atRest } from '../at-rest.ts';

type Box = { x: number; y: number; width: number; height: number };

/** Whether a control must be dragged up to be reached: the keyboard covers its bottom edge, or
 *  all of it (the accessibility tree then reports no box for it). */
export function coveredByKeyboard(box: Box | null | undefined, top: number) {
  return !box || box.y + box.height > top;
}

/**
 * The resting box of `locator` once it is above the keyboard whose top edge is `top`: as it is,
 * or after one slow drag up on the screen from `from` to `to` (the visual viewport pans first,
 * as in Chromium). A control the keyboard covers entirely has no box until the drag.
 */
export async function reachAboveKeyboard(
  screen: Screen,
  locator: Locator,
  top: number,
  drag: { from: number; to: number },
) {
  const box = (await locator.isVisible()) ? await atRest(locator) : null;
  if (!coveredByKeyboard(box, top)) return box!;
  const x = '50%' as const;
  await screen.swipe({ from: { x, y: drag.from }, to: { x, y: drag.to }, duration: 900 });
  return atRest(locator);
}
