/**
 * The height of a row, or null when the row has no box, as in a hidden List. A height of 0 is a height.
 */
function heightOf(node) {
  const { height } = node.getBoundingClientRect();
  return height > 0 || node.getClientRects().length > 0 ? height : null;
}

/**
 * How many rounds of "rows are measured, the List renders more rows" go on inside one update. React and
 * Octane both stop a component with an error at 50 updates inside each other, and an app can have its own
 * around the List, so half of that is the limit.
 */
export const MEASURE_ROUNDS = 25;

/**
 * Passes the measured rows of a web List on, `MEASURE_ROUNDS` rounds at once and the rest in the next frame.
 * Until then the heights wait here, so what is on the screen and the offset still belong together.
 *
 * `apply(row, key, height)` takes a height, and renders and returns true when that moves a row. `hasRow(row, key)` says whether a row that waited is
 * still in its place: a row that moved is measured again.
 */
export function createMeasureRounds(
  { apply, hasRow },
  { requestFrame = (run) => requestAnimationFrame(run), cancelFrame = (id) => cancelAnimationFrame(id) } = {},
) {
  let rounds = 0;
  let changed = false;
  let waiting = [];
  let frame = null;

  function take(row, key, height) {
    if (apply(row, key, height)) changed = true;
  }

  function flush() {
    const rows = waiting;
    frame = null;
    rounds = 0;
    waiting = [];
    for (const [row, key, height] of rows) if (hasRow(row, key)) take(row, key, height);
  }

  return {
    measure(row, key, node) {
      const height = heightOf(node);
      if (height === null) return;
      if (frame === null) take(row, key, height);
      else waiting.push([row, key, height]);
    },
    /** After each render of the List, when its rows were measured. */
    rendered() {
      rounds = changed ? rounds + 1 : 0;
      changed = false;
      if (rounds >= MEASURE_ROUNDS && frame === null) frame = requestFrame(flush);
    },
    /** The List goes away. */
    stop() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      rounds = 0;
      waiting = [];
    },
  };
}
