import type { Locator } from 'e2e';

/**
 * Waits until `locator` has stopped moving (a scroll's momentum has ended, a keyboard has finished
 * riding up) and gives its box: two reads in a row that agree, not a fixed pause.
 */
export async function atRest(locator: Pick<Locator, 'boundingBox'>, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let last = await locator.boundingBox();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const now = await locator.boundingBox();
    if (JSON.stringify(now) === JSON.stringify(last)) {
      if (!now) throw new Error('Expected the element on screen once it came to rest');
      return now;
    }
    if (Date.now() > deadline) throw new Error(`The element was still moving after ${timeout} ms`);
    last = now;
  }
}
