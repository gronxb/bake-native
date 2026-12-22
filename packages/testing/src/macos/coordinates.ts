/**
 * Pure macOS window geometry, coordinate conversion, and scroll-wheel math.
 * Zero dependency on AppKit, Quartz, or Node I/O so every edge case runs in milliseconds.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type ScrollDirection = 'up' | 'down' | 'left' | 'right';
export type Momentum = 'none' | 'slow' | 'fast';

/** Whether `rect` has strictly positive width and height. */
export function hasArea(rect: Rect | undefined): rect is Rect {
  return rect !== undefined && rect.width > 0 && rect.height > 0;
}

/** The centre point of `rect`. */
export function centreOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** The overlapping rectangle of `a` and `b`, or an empty rect if disjoint. */
export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** Whether `point` lies inside `[0, size.width) x [0, size.height)`. */
export function pointInsideWindow(point: Point, size: Size): boolean {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= 0 &&
    point.y >= 0 &&
    point.x < size.width &&
    point.y < size.height
  );
}

/**
 * Converts a window-local top-down point (DIPs from top-left of the window, including title bar)
 * to Quartz global top-down screen coordinates (`CGWindowBounds` / `AXUIElementCopyElementAtPosition` space).
 */
export function windowLocalToScreenTopDown(windowBounds: Rect, localPoint: Point): Point {
  return {
    x: windowBounds.x + localPoint.x,
    y: windowBounds.y + localPoint.y,
  };
}

/**
 * Converts a Quartz global top-down frame (from `AXPosition` + `AXSize`) to window-local top-down coordinates.
 */
export function screenTopDownRectToWindowLocal(windowBounds: Rect, screenRect: Rect): Rect {
  return {
    x: screenRect.x - windowBounds.x,
    y: screenRect.y - windowBounds.y,
    width: screenRect.width,
    height: screenRect.height,
  };
}

/**
 * Converts a window-local top-down point to the `NSPoint` passed to
 * `NSEvent.mouseEvent(..., location:, windowNumber:)`, whose `.cgEvent!` flips Y against
 * `CGDisplayBounds(CGMainDisplayID()).height` so GPUI receives the exact window-local `(x, y)` point.
 */
export function windowLocalToNsEventLocation(mainDisplayHeight: number, localPoint: Point): Point {
  return {
    x: localPoint.x,
    y: mainDisplayHeight - localPoint.y,
  };
}

/**
 * Whether two rects match within `tolerancePx` on every edge/dimension.
 */
export function rectClose(a: Rect | undefined, b: Rect | undefined, tolerancePx = 2.5): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= tolerancePx &&
    Math.abs(a.y - b.y) <= tolerancePx &&
    Math.abs(a.width - b.width) <= tolerancePx &&
    Math.abs(a.height - b.height) <= tolerancePx
  );
}

/** Whether two cursor points are unchanged (within sub-pixel float noise). */
export function cursorUnchanged(before: Point, after: Point, tolerancePx = 0.5): boolean {
  return Math.abs(before.x - after.x) <= tolerancePx && Math.abs(before.y - after.y) <= tolerancePx;
}

const SWIPE_FRACTION: Record<Momentum, number> = {
  none: 0.7,
  slow: 0.35,
  fast: 1.4,
};

const MIN_WHEEL_PX = 80;

/**
 * Computes macOS continuous scroll-wheel pixel deltas `{ dx, dy }` for a directional swipe over `box`.
 *
 * Sign convention (matching `bake-host-gpui`'s `handle_scroll(x, y, -dx, -dy)`):
 * - `'down'` reveals content below -> negative `dy` (increases `scrollTop`)
 * - `'up'` reveals content above -> positive `dy` (decreases `scrollTop`)
 * - `'right'` reveals content to the right -> negative `dx` (increases `scrollLeft`)
 * - `'left'` reveals content to the left -> positive `dx` (decreases `scrollLeft`)
 */
export function swipeWheelDeltas(
  direction: ScrollDirection,
  momentum: Momentum | undefined,
  box: Size,
): { readonly dx: number; readonly dy: number; readonly steps: number } {
  const factor = SWIPE_FRACTION[momentum ?? 'none'];
  const vertical = direction === 'up' || direction === 'down';
  const span = Math.max(MIN_WHEEL_PX, Math.round((vertical ? box.height : box.width) * factor));
  const steps = momentum === 'fast' ? 6 : momentum === 'slow' ? 2 : 4;
  switch (direction) {
    case 'down':
      return { dx: 0, dy: -span, steps };
    case 'up':
      return { dx: 0, dy: span, steps };
    case 'right':
      return { dx: -span, dy: 0, steps };
    case 'left':
      return { dx: span, dy: 0, steps };
  }
}
