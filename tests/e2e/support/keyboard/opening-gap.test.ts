import { describe, expect, test } from 'vitest';
import { openingProblem } from './motion.ts';

// The positions are from recordings on Android 9 at an animator scale of 4.
const DISTANCE = 334;
const REST = Array<number>(10).fill(0);
const CURVE = [232, 267, 286, 306, 313, 317, 321, 324, 326, 328, 330, 331, 332, 333, 334, 334];
const LONG_FIRST_STEP = [250, 284, 300, 318, 323, 330, 332, 334, 334];

/** Frames 16 ms apart, but the first one that moves comes `gap` ms after the frame before it. */
function problem(moving: readonly number[], gap: number, rest: readonly number[] = REST) {
  const samples = [...rest, ...moving];
  const times = samples.map((_, i) => i * 16 + (i >= rest.length ? gap - 16 : 0));
  return openingProblem(samples, DISTANCE, 4, times);
}

describe('an opening with the times of its frames', () => {
  test('passes when each step is within the limit of one frame, whatever the gap', () => {
    for (const gap of [0, 16, 94]) expect(problem(CURVE, gap)).toBeNull();
  });

  test('cannot answer a step that the curve can make in the logged time', () => {
    expect(problem(LONG_FIRST_STEP, 22)).toMatch(
      /^cannot answer: frame 10 moves 250 of 334 in 22 ms, the curve at most 27\d\.\d in 42 ms and 233\.4 in one frame$/,
    );
  });

  test('fails a step that the curve cannot make in the logged time', () => {
    expect(problem(LONG_FIRST_STEP, 0)).toMatch(
      /^frame 10 moves 250 of 334 in 0 ms, the curve at most 24\d\.\d in 20 ms/,
    );
  });

  test('fails the planted jump with its distance, the curve and the time', () => {
    const jump = Array<number>(8).fill(334);
    for (const gap of [0, 50, 53])
      expect(problem(jump, gap, [0, 0, 0, 0])).toMatch(
        new RegExp(`^frame 4 moves 334 of 334 in ${gap} ms, the curve at most \\d+\\.\\d in ${gap + 20} ms`),
      );
  });

  describe('a step without an answer hides nothing else', () => {
    test('a page that goes back', () => {
      expect(problem([250, 284, 280, 318, 334], 22)).toBe('frame 12 goes back by 4');
    });

    test('a page that goes past its end', () => {
      expect(problem([250, 284, 337, 336, 335, 334], 22)).toBe('frame 12 is at 337, past the end at 334');
    });

    test('a page that ends at another place', () => {
      expect(problem([250, 284, 318, 330], 22)).toBe('it ends at 330, not at 334');
    });

    test('a page that moves after the keyboard', () => {
      const still = Array<number>(45).fill(330);
      expect(problem([250, 284, 318, ...still, 334], 22)).toBe("frame 58 moves 4 after the keyboard's movement");
    });
  });
});
