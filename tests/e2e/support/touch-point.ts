export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A line that says where a touch lands in the box of its target, for the log of a run. */
export const touchLine = (name: string, { x, y, width, height }: Box, at: Point) =>
  `${name}: box x ${x} to ${x + width}, y ${y} to ${y + height}, touch at ${at.x}, ${at.y}`;

/** Throws when a touch at `at` does not land inside `box`: such a press says nothing about its target. */
export function expectTouchIn(name: string, box: Box, at: Point) {
  const inside = at.x > box.x && at.x < box.x + box.width && at.y > box.y && at.y < box.y + box.height;
  if (!inside) throw new Error(`The touch is beside its target. ${touchLine(name, box, at)}`);
}
