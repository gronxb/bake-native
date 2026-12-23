import type { Locator } from 'e2e';

/**
 * Waits until `locator` has stopped moving (a scroll's momentum has ended, a keyboard has finished
 * riding up) and gives its box: `agreeing` reads in a row that are equal, not a fixed pause. Ask for more
 * than two where the movement can start late. Still moving at `timeout` fails with
 * the last positions.
 */
export async function atRest(locator: Pick<Locator, 'boundingBox'>, timeout = 8000, agreeing = 2) {
  const deadline = Date.now() + timeout;
  let last = await locator.boundingBox();
  const places = [place(last)];
  let equal = 1;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const now = await locator.boundingBox();
    places.push(place(now));
    equal = JSON.stringify(now) === JSON.stringify(last) ? equal + 1 : 1;
    if (equal >= agreeing) {
      if (!now) throw new Error('Expected the element on screen once it came to rest');
      return now;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `The element was still moving after ${timeout} ms. Last positions: ${places.slice(-8).join(', ')}`,
      );
    }
    last = now;
  }
}

type Box = Awaited<ReturnType<Locator['boundingBox']>>;
const place = (box: Box) => (box ? `${box.x},${box.y} ${box.width}x${box.height}` : 'not on screen');
