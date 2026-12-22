import type { Locator } from 'e2e';

/**
 * Waits until `locator` has stopped moving (a scroll's momentum has ended, a keyboard has finished
 * riding up) and gives its box: `agreeing` reads in a row that are equal, not a fixed pause. Ask for more
 * than two where the movement can start late. Still moving at `timeout` fails.
 */
export async function atRest(locator: Pick<Locator, 'boundingBox'>, timeout = 8000, agreeing = 2) {
  const deadline = Date.now() + timeout;
  let last = await locator.boundingBox();
  let equal = 1;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const now = await locator.boundingBox();
    equal = JSON.stringify(now) === JSON.stringify(last) ? equal + 1 : 1;
    if (equal >= agreeing) {
      if (!now) throw new Error('Expected the element on screen once it came to rest');
      return now;
    }
    if (Date.now() > deadline) throw new Error(`The element was still moving after ${timeout} ms`);
    last = now;
  }
}
