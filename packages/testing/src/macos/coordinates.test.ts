import { describe, expect, test } from 'vitest';
import {
  centreOf,
  cursorUnchanged,
  hasArea,
  intersect,
  pointInsideWindow,
  rectClose,
  screenTopDownRectToWindowLocal,
  swipeWheelDeltas,
  windowLocalToNsEventLocation,
  windowLocalToScreenTopDown,
} from './coordinates.ts';

describe('macos coordinates', () => {
  test('converts window-local coordinates to Quartz top-down screen coordinates', () => {
    const win = { x: 120, y: 80, width: 420, height: 844 };
    expect(windowLocalToScreenTopDown(win, { x: 50, y: 441 })).toEqual({ x: 170, y: 521 });
  });

  test('converts Quartz top-down AX frames back to window-local coordinates', () => {
    const win = { x: 120, y: 80, width: 420, height: 844 };
    const screenRect = { x: 140, y: 520, width: 200, height: 36 };
    expect(screenTopDownRectToWindowLocal(win, screenRect)).toEqual({ x: 20, y: 440, width: 200, height: 36 });
  });

  test('converts window-local top-down points to NSEvent location coordinates', () => {
    expect(windowLocalToNsEventLocation(1440, { x: 100, y: 441 })).toEqual({ x: 100, y: 999 });
    expect(windowLocalToNsEventLocation(1080, { x: 12.5, y: 475 })).toEqual({ x: 12.5, y: 605 });
  });

  test('checks window containment and rect intersection accurately', () => {
    expect(pointInsideWindow({ x: 0, y: 0 }, { width: 400, height: 800 })).toBe(true);
    expect(pointInsideWindow({ x: 399.5, y: 799.5 }, { width: 400, height: 800 })).toBe(true);
    expect(pointInsideWindow({ x: -0.1, y: 10 }, { width: 400, height: 800 })).toBe(false);
    expect(pointInsideWindow({ x: 400, y: 10 }, { width: 400, height: 800 })).toBe(false);
    expect(pointInsideWindow({ x: Number.NaN, y: 10 }, { width: 400, height: 800 })).toBe(false);

    const clipped = intersect({ x: -10, y: 10, width: 100, height: 50 }, { x: 0, y: 0, width: 400, height: 40 });
    expect(clipped).toEqual({ x: 0, y: 10, width: 90, height: 30 });
    expect(hasArea(clipped)).toBe(true);
    expect(centreOf(clipped)).toEqual({ x: 45, y: 25 });
    expect(hasArea(intersect({ x: 500, y: 0, width: 50, height: 50 }, { x: 0, y: 0, width: 400, height: 400 }))).toBe(
      false,
    );
  });

  test('compares rects and cursor positions within tolerance', () => {
    expect(rectClose({ x: 10, y: 20, width: 100, height: 36 }, { x: 11, y: 19, width: 101, height: 35 })).toBe(true);
    expect(rectClose({ x: 10, y: 20, width: 100, height: 36 }, { x: 20, y: 20, width: 100, height: 36 })).toBe(false);
    expect(cursorUnchanged({ x: 321.2, y: 654.8 }, { x: 321.4, y: 654.7 })).toBe(true);
    expect(cursorUnchanged({ x: 321, y: 654 }, { x: 330, y: 654 })).toBe(false);
  });

  test('computes directional wheel deltas matching GPUI scroll sign conventions', () => {
    const box = { width: 390, height: 300 };
    const down = swipeWheelDeltas('down', 'none', box);
    expect(down.dx).toBe(0);
    expect(down.dy).toBeLessThan(0);

    const up = swipeWheelDeltas('up', 'none', box);
    expect(up.dx).toBe(0);
    expect(up.dy).toBeGreaterThan(0);

    const right = swipeWheelDeltas('right', 'slow', box);
    expect(right.dx).toBeLessThan(0);
    expect(right.dy).toBe(0);

    const left = swipeWheelDeltas('left', 'fast', box);
    expect(left.dx).toBeGreaterThan(0);
    expect(left.dy).toBe(0);
    expect(Math.abs(left.dx)).toBeGreaterThan(Math.abs(right.dx));
  });
});
