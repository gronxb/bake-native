// How fast the frames of a raw recording came. A frame has no time of its own, so the recorder also logs the size
// of its file: a frame came when the file first held all of it. The log has a line every 20 ms or so.
import type { RawFrame } from '../raw-frames.ts';

/** When each frame came, in ms. `log`: lines of `<seconds since the epoch> <bytes in the file>`. */
export function frameTimes(frames: readonly RawFrame[], log: string): number[] {
  const lines = log
    .split('\n')
    .map((line) => /^(\d+\.\d+) (\d+)\r?$/.exec(line))
    .filter((match) => match !== null)
    .map(([, seconds, bytes]) => ({ ms: Number(seconds) * 1000, bytes: Number(bytes) }));
  return frames.map(({ end }, i) => {
    // The last frames can come between the last line and the end of the recording.
    const line = lines.find(({ bytes }) => bytes >= end) ?? lines.at(-1);
    if (!line) throw new Error(`The log of the recording has no time for frame ${i}`);
    return line.ms;
  });
}

type Samples = readonly (number | null)[];

/** The frames that show another position than the one before. */
const movedFrames = (samples: Samples) => samples.flatMap((at, i) => (i > 0 && at !== samples[i - 1] ? [i] : []));

/**
 * Why a recording cannot say how the page moved, or null. From the first moved frame to the last one, the device has
 * to copy at least 20 frames per second. The time before and after does not count: a page at rest gives no frames.
 * One moved frame alone is a jump, whatever the pace.
 */
export function notMeasured(samples: Samples, times: readonly number[]): string | null {
  const moved = movedFrames(samples);
  if (moved.length < 2) return null;
  const [first, last] = [moved[0], moved.at(-1)!];
  const slow = (last - first) * 1000 < 20 * (times[last] - times[first]);
  return slow ? 'not measured: the device copied fewer than 20 frames per second during the movement' : null;
}

/** What tells a page that jumped from a device that copied too few frames. */
export function describePace(samples: Samples, times: readonly number[]): string {
  const moved = movedFrames(samples);
  if (!moved.length) return `${samples.length} frames, none of them moved`;
  const [first, last] = [moved[0], moved.at(-1)!];
  const time = times[last] - times[first];
  const gaps = times.slice(first + 1, last + 1).map((ms, i) => ms - times[first + i]);
  const rate = time > 0 ? `${((gaps.length * 1000) / time).toFixed(0)} per second` : 'no measurable time';
  return (
    `${gaps.length + 1} frames during the movement in ${time.toFixed(0)} ms (${rate}), ` +
    `largest gap ${Math.max(0, ...gaps).toFixed(0)} ms, ` +
    `the first ${(times[first] - times[first - 1]).toFixed(0)} ms after the frame before it`
  );
}
