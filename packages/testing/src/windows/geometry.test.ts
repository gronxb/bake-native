// pnpm exec vitest run packages/testing/src/windows/geometry.test.ts
import { describe, expect, test } from 'vitest';
import {
  centreOf,
  hasArea,
  intersect,
  nearestPoint,
  offset,
  sameRect,
  scrollToward,
  shows,
  swipeScroll,
  viewportFrame,
  wheelUnits,
} from './geometry.ts';

describe('boxes', () => {
  const frame = { x: 16, y: 90, width: 370, height: 230 };

  test('the part of one box inside another has no area when they do not meet', () => {
    expect(intersect({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 60, width: 100, height: 100 })).toEqual({
      x: 50,
      y: 60,
      width: 50,
      height: 40,
    });
    expect(hasArea(intersect(frame, { x: 16, y: 400, width: 10, height: 10 }))).toBe(false);
    expect(hasArea(undefined)).toBe(false);
    expect(hasArea({ x: 0, y: 0, width: 0, height: 5 })).toBe(false);
  });

  test('a frame shows a box that fits when all of it is inside, to a pixel', () => {
    expect(shows(frame, { x: 16, y: 90, width: 370, height: 20 })).toBe(true);
    expect(shows(frame, { x: 16, y: 300.5, width: 370, height: 20 })).toBe(true);
    expect(shows(frame, { x: 16, y: 302, width: 370, height: 20 })).toBe(false);
    expect(shows(frame, { x: 16, y: 80, width: 370, height: 20 })).toBe(false);
  });

  test('a frame shows a box larger than it when the box fills it', () => {
    expect(shows(frame, { x: 16, y: 0, width: 370, height: 900 })).toBe(true);
    expect(shows(frame, { x: 16, y: 100, width: 370, height: 900 })).toBe(false);
  });

  test('the same box, a centre, a point moved to another origin', () => {
    expect(sameRect(frame, { ...frame })).toBe(true);
    expect(sameRect(frame, { ...frame, y: 91 })).toBe(false);
    expect(sameRect(undefined, frame)).toBe(false);
    expect(centreOf(frame)).toEqual({ x: 201, y: 205 });
    expect(offset({ x: 10, y: 20 }, { x: 0, y: 34 })).toEqual({ x: 10, y: 54 });
    // Only the point leaves: what else the origin carries is not the point's.
    expect(offset({ x: 1, y: 2 }, { x: 0, y: 34, width: 402, height: 874 } as any)).toEqual({ x: 1, y: 36 });
  });
});

describe('the viewport in the client area', () => {
  const client = { width: 402, height: 908 };

  test('a root that is the whole client area is the whole client area', () => {
    expect(viewportFrame({ x: 0, y: 0, width: 402, height: 908 }, client)).toEqual({
      x: 0,
      y: 0,
      width: 402,
      height: 908,
    });
  });

  test("a root that is the app's content area under a title bar is that area", () => {
    expect(viewportFrame({ x: 0, y: 34, width: 402, height: 874 }, client)).toEqual({
      x: 0,
      y: 34,
      width: 402,
      height: 874,
    });
  });

  test('a root that is the window with its frame is cut to the client area', () => {
    expect(viewportFrame({ x: -8, y: -31, width: 418, height: 947 }, client)).toEqual({
      x: 0,
      y: 0,
      width: 402,
      height: 908,
    });
  });

  test('a root with no box, or one outside the client area, leaves the whole client area', () => {
    const whole = { x: 0, y: 0, width: 402, height: 908 };
    expect(viewportFrame(undefined, client)).toEqual(whole);
    expect(viewportFrame({ x: 0, y: 0, width: 0, height: 0 }, client)).toEqual(whole);
    expect(viewportFrame({ x: 500, y: 0, width: 100, height: 100 }, client)).toEqual(whole);
  });
});

describe('the wheel', () => {
  test("a notch (120) scrolls the system's lines of 24 DIPs each", () => {
    expect(wheelUnits(72)).toBe(120);
    expect(wheelUnits(-72)).toBe(-120);
    expect(wheelUnits(144, 3)).toBe(240);
    expect(wheelUnits(24, 1)).toBe(120);
    expect(wheelUnits(120, 5)).toBe(120);
    expect(wheelUnits(0)).toBe(0);
  });

  test('a distance always turns the wheel, and an unusable setting counts as three lines', () => {
    expect(wheelUnits(0.1)).toBe(1);
    expect(wheelUnits(-0.1)).toBe(-1);
    // "One screen at a time" (WHEEL_PAGESCROLL) and zero are not line counts.
    expect(wheelUnits(72, 0xffffffff)).toBe(120);
    expect(wheelUnits(72, 0)).toBe(120);
  });

  test('a swipe scrolls toward its direction by a share of the box: down shows what is below', () => {
    const box = { width: 400, height: 800 };
    expect(swipeScroll('down', undefined, box)).toEqual({ x: 0, y: 400 });
    expect(swipeScroll('up', undefined, box)).toEqual({ x: 0, y: -400 });
    expect(swipeScroll('right', undefined, box)).toEqual({ x: 200, y: 0 });
    expect(swipeScroll('left', undefined, box)).toEqual({ x: -200, y: 0 });
    expect(swipeScroll('down', 'none', box)).toEqual({ x: 0, y: 400 });
    expect(swipeScroll('down', 'slow', box)).toEqual({ x: 0, y: 600 });
    expect(swipeScroll('down', 'fast', box)).toEqual({ x: 0, y: 1200 });
  });

  test('a direction that is none of the four is refused, and the refusal names the four', () => {
    expect(() => swipeScroll('diagonal', undefined, { width: 1, height: 1 })).toThrow(
      expect.objectContaining({
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'bake-windows-engine: no swipe direction "diagonal". Swipe up, down, left or right',
      }),
    );
  });

  test('scrolling into view: how far, and where over the container the wheel turns', () => {
    const frame = { x: 16, y: 90, width: 370, height: 230 };
    const below = { x: 71, y: 962, width: 300, height: 20 };
    expect(scrollToward(frame, below)).toEqual({ x: 20, y: 767 });
    expect(scrollToward(frame, { x: 16, y: 90, width: 370, height: 230 })).toEqual({ x: 0, y: 0 });
    expect(scrollToward(frame, { x: -200, y: 100, width: 100, height: 20 })).toEqual({ x: -351, y: -95 });
    // Over the container's edge nearest the node, 12 DIPs inside it.
    expect(nearestPoint(frame, below)).toEqual({ x: 221, y: 308 });
    expect(nearestPoint(frame, { x: -200, y: 100, width: 100, height: 20 })).toEqual({ x: 28, y: 110 });
    // A container thinner than the inset takes the wheel on its middle line.
    expect(nearestPoint({ x: 0, y: 0, width: 400, height: 10 }, below)).toEqual({ x: 221, y: 5 });
  });
});
