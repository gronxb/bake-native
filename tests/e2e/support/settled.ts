/**
 * The first value that two readings in a row agree on. For the place of a view on a screen that may still
 * slide in: one reading can come from the middle of the motion. An error if it never comes to rest.
 */
export async function settled<T>(read: () => Promise<T>, pause: () => Promise<unknown>, tries = 20): Promise<T> {
  let last = await read();
  for (let i = 1; i < tries; i++) {
    await pause();
    const now = await read();
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error(`still moving after ${tries} readings, the last one was ${JSON.stringify(last)}`);
}
