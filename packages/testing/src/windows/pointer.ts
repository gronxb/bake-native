// The pointer over the app's window: clicks, moves, drags and the wheel as window messages the
// probe posts. Points come in the viewport's DIPs and leave in the client area's.
import { setTimeout as sleep } from 'node:timers/promises';
import { fail } from './errors.ts';
import {
  centreOf,
  hasArea,
  intersect,
  nearestPoint,
  offset,
  type Point,
  type Rect,
  sameRect,
  scrollToward,
  shows,
  wheelUnits,
} from './geometry.ts';
import { FRAME_PAUSE_MS, type Seen, type Surface } from './surface.ts';
import { type Binding, ROOT_ID } from './tree.ts';

export function boundIn(seen: Seen, ref: { id: string }): Binding {
  const node = seen.bindings.get(ref.id);
  if (!node) throw fail('NODE_STALE', `node ${ref.id} is gone`);
  return node;
}

/** How long a swipe waits for the window to show that it scrolled. */
export const SWIPE_SETTLE_MS = 500;

/** Whether a node of `before` is gone, has come, or shows somewhere else in `after`. */
export function layoutMoved(before: Seen, after: Seen): boolean {
  if (before.bindings.size !== after.bindings.size) return true;
  for (const [id, node] of before.bindings) {
    const now = after.bindings.get(id);
    if (!now || !sameRect(now.rect, node.rect)) return true;
  }
  return false;
}

export function createPointer(surface: Surface) {
  const inClient = (point: Point) => offset(point, surface.frame());
  const bound = async (ref: { id: string }) => boundIn(await surface.read(), ref);

  const click = (point: Point, how: Record<string, unknown> = {}) =>
    surface.probe('click', { hwnd: surface.hwnd(), ...inClient(point), ...how });

  const move = (point: Point) => surface.probe('move', { hwnd: surface.hwnd(), ...inClient(point) });

  /** The left button pressed at `from`, held, moved to `to` over `durationMs`, and released. */
  const drag = async (from: Point, to: Point, durationMs: number, holdMs: number) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8));
    await surface.probe('drag', {
      hwnd: surface.hwnd(),
      path: [inClient(from), inClient(to)],
      holdMs,
      stepMs: Math.max(1, Math.round(durationMs / steps)),
    });
  };

  /** Turns the wheel over `point` to scroll `by` DIPs: positive `y` shows what is below, `x` what is right. */
  const scrollAt = async (point: Point, by: Point) => {
    const wheel = surface.wheel();
    const dy = -wheelUnits(by.y, wheel.lines);
    const dx = wheelUnits(by.x, wheel.chars);
    if (dx === 0 && dy === 0) return;
    await surface.probe('wheel', { hwnd: surface.hwnd(), ...inClient(point), dx, dy });
  };

  /**
   * A swipe: the wheel turned as `scrollAt` turns it, returning once the window shows what it
   * scrolled (the host scrolls and updates its tree on a later frame, and a read before then
   * would find the screen as it was). A wheel that moves nothing (the end of the page, a locked
   * page) returns after SWIPE_SETTLE_MS.
   */
  const swipeAt = async (point: Point, by: Point) => {
    const before = await surface.read();
    await scrollAt(point, by);
    const until = Date.now() + SWIPE_SETTLE_MS;
    while (Date.now() < until) {
      await sleep(FRAME_PAUSE_MS / 2);
      if (layoutMoved(before, await surface.read())) return;
    }
  };

  /**
   * Scrolls until the viewport shows the node, one container at a time from the innermost: a
   * container that does not show the node takes the wheel over its own box, first at the point
   * nearest the node (what is there scrolls with the node, not on its own), then at its centre.
   * One the wheel does not move the node in is passed over: a box may leave its content unclipped.
   */
  const scrollIntoView = async (ref: { id: string }, context?: any) => {
    const deadline = Date.now() + Math.min(context?.timeoutMs ?? 20000, 20000);
    const still = new Map<string, number>();
    for (let round = 0; round < 60; round += 1) {
      const seen = await surface.read();
      const node = boundIn(seen, ref);
      if (!hasArea(node.rect)) throw fail('NOT_ACTIONABLE', `node ${ref.id} has no box to scroll to`);
      const view = { x: 0, y: 0, ...seen.viewport };
      let blocker: { id: string; frame: Rect } | undefined;
      for (let id = node.parent; id !== undefined && !blocker; id = seen.bindings.get(id)?.parent) {
        const box = id === ROOT_ID ? view : seen.bindings.get(id)?.rect;
        const frame = hasArea(box) ? intersect(box, view) : undefined;
        if (frame && hasArea(frame) && (still.get(id) ?? 0) < 2 && !shows(frame, node.rect)) blocker = { id, frame };
      }
      if (!blocker) {
        if (shows(view, node.rect)) return;
        throw fail('NOT_ACTIONABLE', `node ${ref.id} did not scroll into the window`);
      }
      if (Date.now() > deadline || context?.signal?.aborted)
        throw fail('NOT_ACTIONABLE', `node ${ref.id} did not scroll into the window in time`);
      const tried = still.get(blocker.id) ?? 0;
      const over = tried === 0 ? nearestPoint(blocker.frame, node.rect) : centreOf(blocker.frame);
      await scrollAt(over, scrollToward(blocker.frame, node.rect));
      await sleep(FRAME_PAUSE_MS * 2);
      still.set(blocker.id, sameRect((await bound(ref)).rect, node.rect) ? tried + 1 : 0);
    }
    throw fail('NOT_ACTIONABLE', `node ${ref.id} did not scroll into the window`);
  };

  /** Where a pointer lands on a node: its centre, once the window shows it and it holds still. */
  const aim = async (ref: { id: string }, context?: any) => {
    let seen = await surface.read();
    let node = boundIn(seen, ref);
    if (!hasArea(node.rect)) throw fail('NOT_ACTIONABLE', `node ${ref.id} has no box to point at`);
    if (ref.id !== ROOT_ID) {
      // A node no scrolling shows whole still takes the pointer on the part the window shows.
      await scrollIntoView(ref, context).catch((error) => {
        if (error?.code !== 'NOT_ACTIONABLE') throw error;
      });
      seen = await surface.read();
      node = boundIn(seen, ref);
      if (!hasArea(node.rect) || !hasArea(intersect(node.rect, { x: 0, y: 0, ...seen.viewport })))
        throw fail('NOT_ACTIONABLE', `node ${ref.id} is not in the window to point at`);
    }
    for (let i = 0; i < 10; i += 1) {
      await sleep(FRAME_PAUSE_MS);
      seen = await surface.read();
      const again = boundIn(seen, ref);
      if (sameRect(again.rect, node.rect)) break;
      node = again;
    }
    const point = centreOf(intersect(node.rect!, { x: 0, y: 0, ...seen.viewport }));
    return { point, node };
  };

  return { click, move, drag, scrollAt, swipeAt, scrollIntoView, aim };
}

export type Pointer = ReturnType<typeof createPointer>;
