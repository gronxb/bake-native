// Test data: the opening that BakeNative runs below Android 11, computed apart from motion.ts.

/** The curve on its own terms: x(t) and y(t) of the cubic Bézier (0, 1.1), (0, 1), solved by halving. */
function bezier(x: number): number {
  let [low, high] = [0, 1];
  for (let i = 0; i < 50; i++) {
    const t = (low + high) / 2;
    if (t ** 3 < x) low = t;
    else high = t;
  }
  const t = low;
  return Math.min(1, 3.3 * (1 - t) * (1 - t) * t + 3 * (1 - t) * t * t + t * t * t);
}

/** Positions of an opening of `distance`, one frame every `every` 60 Hz frames, first at `phase` of a frame. */
export function film(distance: number, scale: number, phase = 1, every = 1): number[] {
  const at = [0, 0];
  for (let n = phase; at.length < 3 || at.at(-1)! < distance; n += every)
    at.push(n / 60 >= 0.16 * scale ? distance : Math.round(distance * bezier((n / 60) * (1 / (0.16 * scale)))));
  return [...at, distance, distance];
}
