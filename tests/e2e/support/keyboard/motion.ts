// How far a page may move in one frame while BakeNative moves it with the keyboard. Below Android 11
// the system tells only the keyboard's final height, so BakeNative runs the movement itself
// (BakeImeMotion.kt): 160 ms with the opening curve of AndroidX, whose first frame is a large step.

const DURATION_MS = 160;
const FRAME_MS = 1000 / 60;

/** `PathInterpolator(0, 1.1, 0, 1)` at `x` from 0 to 1. Both control points have x = 0, so x is t cubed. */
function opening(x: number): number {
  const t = Math.cbrt(Math.min(1, Math.max(0, x)));
  return Math.min(1, 3 * 1.1 * (1 - t) ** 2 * t + 3 * (1 - t) * t ** 2 + t ** 3);
}

/** The largest part of the way in one 60 Hz frame, wherever the frame falls. `scale` is Android's animator scale. */
export function largestOpeningStep(scale: number): number {
  const frame = FRAME_MS / (DURATION_MS * scale);
  let largest = 0;
  for (let i = 0; i <= 1000; i++) largest = Math.max(largest, opening(i / 1000 + frame) - opening(i / 1000));
  return largest;
}

/** The frames that move the page when an opening of `distance` is seen at 20 frames per second. */
export function fewestOpeningFrames(distance: number, scale: number): number {
  const at = Array.from({ length: Math.ceil((DURATION_MS * scale) / 50) + 1 }, (_, i) =>
    Math.round(distance * opening((i * 50) / (DURATION_MS * scale))),
  );
  return at.filter((position, i) => i > 0 && position !== at[i - 1]).length;
}

/** Null when the recording shows enough of the opening to judge it. */
export function tooFewFrames(samples: readonly number[], distance: number, scale: number): string | null {
  const moved = samples.filter((at, i) => i > 0 && at !== samples[i - 1]).length;
  const fewest = fewestOpeningFrames(distance, scale);
  return moved < fewest ? `too few frames: ${moved} show the movement, at least ${fewest} are needed` : null;
}

/** What is wrong with an opening that BakeNative moves itself, or null. `samples` is the position in each frame. */
export function openingProblem(samples: readonly number[], distance: number, scale: number): string | null {
  const steps = samples.slice(1).map((at, i) => at - samples[i]);
  const first = steps.findIndex((step) => step !== 0);
  if (first < 0) return 'it does not move';
  if (samples[0] !== 0) return `it starts at ${samples[0]}`;
  if (Math.abs(samples.at(-1)! - distance) > 1) return `it ends at ${samples.at(-1)}, not at ${distance}`;
  const limit = distance * largestOpeningStep(scale) + 1;
  const last = first + Math.ceil((DURATION_MS * scale) / FRAME_MS) + 1;
  for (const [i, step] of steps.entries()) {
    if (step < -1) return `frame ${i + 1} goes back by ${-step}`;
    if (step > limit) return `frame ${i + 1} moves ${step} of ${distance}, the curve at most ${limit.toFixed(1)}`;
    if (i > last && Math.abs(step) > 1) return `frame ${i + 1} moves ${step} after the keyboard's movement`;
  }
  return null;
}
