import type { Locator, Screen } from 'e2e';
import { atRest } from './at-rest.ts';
import { isDesktop } from './platform.ts';

/**
 * Held this much longer than asked, because a page can hear the press-in some ms after the button went down.
 * On Windows a slow window took the press so late that up to 77 ms of a hold were lost (#854). No button that is
 * held with `hold` has a long-press action, because a late release could come near the 500 ms of a long press.
 */
const spareMs = (platform: string) => (platform === 'windows' ? 150 : 50);
const HELD = /^held (\d+): events (\d+) ms, handlers (\d+) ms$/;

/**
 * Holds a press on `target` for at least `duration` ms: a finger on iOS and Android, a button of the mouse
 * on web and desktop. A desktop engine refuses `longPress`, because a mouse has none. There a swipe from the
 * middle of the box to the same point keeps the button down for that time.
 *
 * Only the page knows how long it was pressed, so it shows that in a line with the test ID "held" (see
 * tests/pressed-look), and a press that was shorter than asked fails here. `name` says in that message which
 * button it was. On macOS and Windows the host sends no time with an event, so both numbers are taken when
 * JavaScript gets it: they do not show that the window passed the button's down or up on late.
 */
export async function hold(screen: Screen, platform: string, target: Locator, duration: number, name: string) {
  const held = duration + spareMs(platform);
  await heldFor(screen, duration, name, async () => {
    if (!isDesktop(platform)) return target.longPress({ duration: held });
    const { x, y, width, height } = await atRest(target);
    const point = { x: x + width / 2, y: y + height / 2 };
    await screen.swipe({ from: point, to: point, duration: held });
  });
}

/** Does `press` and fails if the page did not hear one press of at least `duration` ms. */
export async function heldFor(screen: Screen, duration: number, name: string, press: () => Promise<unknown>) {
  const line = screen.getByTestId('held');
  const before = (await line.textContent()) ?? '';
  await press();
  const deadline = Date.now() + 5000;
  let now = before;
  while (now === before && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    now = (await line.textContent()) ?? '';
  }
  const problem = heldProblem(before, now, duration);
  if (problem) throw new Error(`${name}: ${problem}`);
}

/** What is wrong with the press between two texts of the line, or undefined. */
export function heldProblem(before: string, now: string, duration: number): string | undefined {
  if (now === before) return `Asked for a press of ${duration} ms, but the page heard no press-out`;
  const [, count, events, handlers] = HELD.exec(now) ?? [];
  if (!count) return `Expected the time of a press, but the page shows "${now}"`;
  const presses = Number(count) - Number(/^held (\d+):/.exec(before)?.[1]);
  if (presses !== 1) return `Asked for one press, but the page heard ${presses} press-outs`;
  if (Number(events) >= duration && Number(handlers) >= duration) return undefined;
  return `Asked for a press of ${duration} ms, but the page was pressed for ${events} ms by its events and ${handlers} ms by its handlers`;
}
