// Boxes, points and scroll distances, in DIPs. Nothing here touches a window.
import { unsupported } from './errors.ts';

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Point, Size {}

export const centreOf = (rect: Rect): Point => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
export const sameRect = (a?: Rect, b?: Rect): boolean =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
export const hasArea = (rect?: Rect): rect is Rect => !!rect && rect.width > 0 && rect.height > 0;
/** `point` moved by `by`: from one origin's coordinates to another's. */
export const offset = (point: Point, by: Point): Point => ({ x: point.x + by.x, y: point.y + by.y });

/** The part of `a` inside `b`; no area when they do not meet. */
export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

/** Whether `frame` shows `rect`: all of it, or all `frame` has room for along each axis. */
export function shows(frame: Rect, rect: Rect): boolean {
  const along = (start: number, length: number, from: number, room: number) =>
    length <= room
      ? start >= from - 1 && start + length <= from + room + 1
      : start <= from + 1 && start + length >= from + room - 1;
  return along(rect.x, rect.width, frame.x, frame.width) && along(rect.y, rect.height, frame.y, frame.height);
}

/** The point of `frame`, a little inside its edge, nearest the centre of `rect`. */
export function nearestPoint(frame: Rect, rect: Rect): Point {
  const to = centreOf(rect);
  const within = (value: number, from: number, length: number) => {
    const inset = Math.min(12, length / 2);
    return Math.min(Math.max(value, from + inset), from + length - inset);
  };
  return { x: within(to.x, frame.x, frame.width), y: within(to.y, frame.y, frame.height) };
}

/**
 * The scroll, in DIPs along each axis, that brings the centre of `rect` to the centre of `frame`.
 * Positive scrolls down or right: the content moves up or left.
 */
export function scrollToward(frame: Rect, rect: Rect): Point {
  const from = centreOf(rect);
  const to = centreOf(frame);
  return { x: Math.round(from.x - to.x), y: Math.round(from.y - to.y) };
}

/** The host scrolls one line 24 DIPs (bake-host-gpui's SCROLL_LINE_PX); a wheel notch is 120. */
const LINE_DIPS = 24;
const NOTCH = 120;

/** The wheel turn that scrolls `dips`, when a notch scrolls `linesPerNotch` lines: never zero for a distance. */
export function wheelUnits(dips: number, linesPerNotch = 3): number {
  const lines = linesPerNotch >= 1 && linesPerNotch <= 100 ? linesPerNotch : 3;
  const units = Math.round((Math.abs(dips) * NOTCH) / (lines * LINE_DIPS));
  return dips === 0 ? 0 : Math.sign(dips) * Math.max(1, units);
}

/**
 * How far a swipe scrolls, in DIPs along each axis: `down` shows what is below and `right` what is
 * to the right, as on every other engine. The distance is a share of the box swiped in.
 */
export function swipeScroll(direction: string, momentum: string | undefined, box: Size): Point {
  const share = momentum === 'fast' ? 1.5 : momentum === 'slow' ? 0.75 : 0.5;
  switch (direction) {
    case 'down':
      return { x: 0, y: Math.round(box.height * share) };
    case 'up':
      return { x: 0, y: -Math.round(box.height * share) };
    case 'right':
      return { x: Math.round(box.width * share), y: 0 };
    case 'left':
      return { x: -Math.round(box.width * share), y: 0 };
    default:
      throw unsupported(`no swipe direction ${JSON.stringify(direction)}`, 'Swipe up, down, left or right');
  }
}

/**
 * The part of the window's client area the app's accessibility root covers: where the viewport
 * is, in client DIPs. A root with no box, or one that does not meet the client area, is the
 * whole client area.
 */
export function viewportFrame(root: Rect | undefined, client: Size): Rect {
  const whole = { x: 0, y: 0, width: client.width, height: client.height };
  const inside = hasArea(root) ? intersect(root, whole) : undefined;
  return hasArea(inside) ? inside : whole;
}
