import type { Locator } from 'e2e';

/**
 * Norrow slides its tabs in and the soft keyboard rides up and down: a step settles before a box
 * is measured or the keyboard is asked for.
 */
export const settle = () => new Promise((r) => setTimeout(r, 900));

export type Box = { x: number; y: number; width: number; height: number };

/** The box of the first match, which must be on screen. */
export async function box(find: () => Locator): Promise<Box> {
  const b = await find().first().boundingBox();
  if (!b) throw new Error('no box');
  return b;
}
