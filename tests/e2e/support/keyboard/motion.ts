// How far a page may move in one frame while BakeNative moves it with the keyboard. Below Android 11
// the system tells only the keyboard's final height, so BakeNative runs the movement itself
// (BakeImeMotion.kt): 160 ms with the opening curve of AndroidX, whose first frame is a large step.

const DURATION_MS = 160;
const FRAME_MS = 1000 / 60;

/**
 * How late the log of a raw recording can be: it has a line every 20 ms or so (record.ts), and a frame gets the time
 * of the first line after it. Not a reserve for a slow device: a larger number needs a measurement of the log.
 * Its price: the curve ends early, so from a logged gap of 236 ms a jump over a whole way of 334 is "cannot answer" and
 * no longer a jump (at an animator scale of 4). The test still fails then.
 */
const LOG_LATE_MS = 20;

/** `PathInterpolator(0, 1.1, 0, 1)` at `x` from 0 to 1. Both control points have x = 0, so x is t cubed. */
function opening(x: number): number {
  const t = Math.cbrt(Math.min(1, Math.max(0, x)));
  return Math.min(1, 3 * 1.1 * (1 - t) ** 2 * t + 3 * (1 - t) * t ** 2 + t ** 3);
}

/** The largest part of the way in `ms`, wherever they fall; by default one 60 Hz frame. `scale` is Android's animator scale. */
export function largestOpeningStep(scale: number, ms = FRAME_MS): number {
  const frame = ms / (DURATION_MS * scale);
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

/**
 * What is wrong with an opening that BakeNative moves itself, or null. `samples` is the position in each frame.
 * `times`: when each frame came, in ms, from a log that can be late. With them a step over the limit has two
 * results. If the curve can move that far in the logged time, the film may miss a frame: "cannot answer", which is no
 * pass. If not, the page jumped. Everything else that is wrong comes before "cannot answer".
 */
export function openingProblem(
  samples: readonly number[],
  distance: number,
  scale: number,
  times?: readonly number[],
): string | null {
  const steps = samples.slice(1).map((at, i) => at - samples[i]);
  const first = steps.findIndex((step) => step !== 0);
  if (first < 0) return 'it does not move';
  if (samples[0] !== 0) return `it starts at ${samples[0]}`;
  if (Math.abs(samples.at(-1)! - distance) > 1) return `it ends at ${samples.at(-1)}, not at ${distance}`;
  const limit = distance * largestOpeningStep(scale) + 1;
  const last = first + Math.ceil((DURATION_MS * scale) / FRAME_MS) + 1;
  let unanswered: string | null = null;
  for (const [i, step] of steps.entries()) {
    if (step < -1) return `frame ${i + 1} goes back by ${-step}`;
    if (samples[i + 1] > distance + 1) return `frame ${i + 1} is at ${samples[i + 1]}, past the end at ${distance}`;
    if (i > last && Math.abs(step) > 1) return `frame ${i + 1} moves ${step} after the keyboard's movement`;
    if (step <= limit) continue;
    const moves = `frame ${i + 1} moves ${step} of ${distance}`;
    if (!times) return `${moves}, the curve at most ${limit.toFixed(1)}`;
    const gap = times[i + 1] - times[i];
    const most = distance * largestOpeningStep(scale, gap + LOG_LATE_MS) + 1;
    const why =
      `${moves} in ${gap.toFixed(0)} ms, the curve at most ${most.toFixed(1)} in ${(gap + LOG_LATE_MS).toFixed(0)} ms` +
      ` and ${limit.toFixed(1)} in one frame`;
    if (step > most) return why;
    unanswered ??= `cannot answer: ${why}`;
  }
  return unanswered;
}
