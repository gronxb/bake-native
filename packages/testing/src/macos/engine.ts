/**
 * macOS E2E engine wrapper that delivers real window-addressed NSEvent clicks, secondary clicks,
 * double clicks, drags, hovers, and continuous scroll-wheel events via `postToPid(pid)` with zero
 * cursor warp, app activation before delivery, and mandatory pre-tap AX occlusion checking.
 *
 * Explicit accessibility actions (`fill`, `clear`, `check`, `uncheck`, `focus`, `selectOption`,
 * `scrollIntoView`, `press`) remain separate explicit calls on the underlying desktop engine and
 * are NEVER invoked as a silent fallback when a real click fails or is occluded.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import {
  defineEngine,
  EngineError,
  type EngineSnapshot,
  type LocatorAction,
  type NodeRef,
  type OperationContext,
  type PointerAction,
  type SemanticNode,
  type ViewportPoint,
} from '@e2e-dev/core/engine';
import { centreOf, hasArea, intersect, type Point, type Rect, type Size, swipeWheelDeltas } from './coordinates.ts';
import { type AppTarget, createMacInputDriver, type MacInputDriver } from './driver.ts';
import { checkTapOcclusion, type TargetDescriptor } from './occlusion.ts';

const ROOT_ID = 'root';
const FRAME_PAUSE_MS = 16;
const SWIPE_SETTLE_MS = 500;
const TAP_HOLD_MS = 30;
const DRAG_HOLD_MS = 250;
const DEFAULT_SWIPE_MS = 300;

export const MACOS_POINTER_ACTIONS = [
  'tap',
  'doubleTap',
  'secondaryTap',
  'hover',
  'swipe',
  'swipeTo',
  'dragTo',
] as const;

export const MACOS_EXTRA_ACTIONS = ['doubleTap', 'hover', 'dragTo'] as const;

export interface MacosEngineOptions {
  /** Path to the `.app` bundle launched by the target. */
  readonly appPath: string;
  /** The base `@e2e-dev/desktop` engine (providing launch, AX snapshot, locate, keyboard, and explicit AX actions). */
  readonly base: Record<string, any>;
  /**
   * Whether `perform(ref, tap|doubleTap|secondaryTap|hover|swipe|dragTo)` uses real window-addressed
   * NSEvent delivery (default `true`). When `false`, `performAt` still uses real NSEvent delivery
   * while `perform` delegates to explicit accessibility actions on `base`.
   */
  readonly realInput?: boolean;
  /** Injectable real-input driver (unit tests pass a mock). */
  readonly driver?: MacInputDriver;
  /** Injectable sleep function (unit tests pass an immediate resolver). */
  readonly pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Explicit accessibility-action call (`AXPress`, `AXShowMenu`, `AXIncrement`/`AXDecrement`, etc.).
 * Kept strictly separate from real pointer clicks — never invoked as a fallback.
 */
export async function performAccessibilityAction(
  base: Record<string, any>,
  ref: NodeRef,
  action: LocatorAction,
  context: OperationContext,
): Promise<void> {
  return base.perform(ref, action, context);
}

function indexTree(node: SemanticNode | undefined, map: Map<string, SemanticNode>): void {
  if (!node) return;
  map.set(node.ref.id, node);
  if (node.children) {
    for (const child of node.children) indexTree(child, map);
  }
}

function sameRect(a: Rect | undefined, b: Rect | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function snapshotMoved(before: ReadonlyMap<string, SemanticNode>, after: ReadonlyMap<string, SemanticNode>): boolean {
  if (before.size !== after.size) return true;
  for (const [id, prev] of before) {
    const next = after.get(id);
    if (!next || !sameRect(prev.rect, next.rect)) return true;
  }
  return false;
}

function toTargetDescriptor(node: SemanticNode): TargetDescriptor {
  return {
    id: node.ref.id,
    role: node.role,
    name: node.name,
    text: node.text,
    testId: node.testId,
    rect: node.rect,
  };
}

function visibleBoxFor(node: SemanticNode, viewport: Size | null): Rect | undefined {
  if (!hasArea(node.rect)) return undefined;
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) return node.rect;
  const clipped = intersect(node.rect, { x: 0, y: 0, ...viewport });
  return hasArea(clipped) ? clipped : undefined;
}

/**
 * Wraps the base macOS desktop engine with window-addressed `NSEvent` real-input delivery
 * (`click`, `secondaryTap`, `doubleTap`, `hover`, `wheel` scroll, `drag`) and pre-tap AX occlusion checking.
 */
export function bakeMacosEngine(options: MacosEngineOptions) {
  const { appPath, base, realInput = true } = options;
  const driver = options.driver ?? createMacInputDriver();
  const pause =
    options.pause ??
    ((ms: number, signal?: AbortSignal) => sleep(ms, undefined, signal ? { signal } : undefined).catch(() => {}));

  const nodes = new Map<string, SemanticNode>();
  let viewport: Size | null = null;

  const currentTarget = (): AppTarget => ({
    appPath,
    ...(viewport && viewport.width > 0 && viewport.height > 0
      ? { viewportWidth: viewport.width, viewportHeight: viewport.height }
      : {}),
  });

  const clearTracked = () => {
    nodes.clear();
    viewport = null;
  };

  const observeAndTrack = async (context: OperationContext, observeOptions?: any): Promise<EngineSnapshot> => {
    const snapshot: EngineSnapshot = await base.observe(context, observeOptions);
    viewport = snapshot.viewport ?? viewport;
    indexTree(snapshot.root, nodes);
    return snapshot;
  };

  const locateAndTrack = async (expression: any, context: OperationContext): Promise<readonly SemanticNode[]> => {
    const matches: readonly SemanticNode[] = await base.locate(expression, context);
    for (const match of matches) indexTree(match, nodes);
    return matches;
  };

  const ensureViewport = async (context: OperationContext): Promise<Size> => {
    if (viewport && viewport.width > 0 && viewport.height > 0) return viewport;
    const snap = await observeAndTrack(context);
    return snap.viewport;
  };

  const resolveNode = async (ref: NodeRef, context: OperationContext): Promise<SemanticNode> => {
    let node = nodes.get(ref.id);
    if (!node) {
      await observeAndTrack(context);
      node = nodes.get(ref.id);
    }
    if (!node) {
      throw new EngineError('NODE_STALE', `node ${ref.id} is not on the screen`, { retryable: true });
    }
    return node;
  };

  const resolveVisibleNode = async (
    ref: NodeRef,
    actionName: string,
    context: OperationContext,
  ): Promise<{
    node: SemanticNode;
    box: Rect;
  }> => {
    let node = await resolveNode(ref, context);
    if (node.states?.hidden === true) {
      await performAccessibilityAction(base, ref, { kind: 'scrollIntoView' }, context);
      await pause(FRAME_PAUSE_MS, context.signal);
      await observeAndTrack(context);
      const refreshed = nodes.get(ref.id);
      if (!refreshed) {
        throw new EngineError('NODE_STALE', `node ${ref.id} disappeared after scrollIntoView`, { retryable: true });
      }
      node = refreshed;
      if (node.states?.hidden === true) {
        throw new EngineError('NOT_ACTIONABLE', `node ${ref.id} is not on screen to ${actionName}`, {
          retryable: false,
        });
      }
    }
    const view = await ensureViewport(context);
    const box = visibleBoxFor(node, view);
    if (!box) {
      throw new EngineError(
        'NOT_ACTIONABLE',
        `node ${ref.id} (${node.role ?? 'element'}) has no visible box to ${actionName}`,
        {
          retryable: false,
        },
      );
    }
    return { node, box };
  };

  const wheelAndSettle = async (
    point: Point,
    direction: 'up' | 'down' | 'left' | 'right',
    momentum: 'none' | 'slow' | 'fast' | undefined,
    box: Size,
    context: OperationContext,
  ): Promise<void> => {
    const beforeSnap = await observeAndTrack(context);
    const beforeMap = new Map<string, SemanticNode>();
    indexTree(beforeSnap.root, beforeMap);

    const { dx, dy, steps } = swipeWheelDeltas(direction, momentum, box);
    await driver.wheel(
      currentTarget(),
      point,
      { dx, dy },
      { steps, signal: context.signal, timeoutMs: context.timeoutMs },
    );

    const deadline = Date.now() + Math.min(SWIPE_SETTLE_MS, Math.max(FRAME_PAUSE_MS, context.timeoutMs));
    while (Date.now() < deadline && !context.signal.aborted) {
      await pause(FRAME_PAUSE_MS, context.signal);
      const afterSnap = await observeAndTrack(context);
      const afterMap = new Map<string, SemanticNode>();
      indexTree(afterSnap.root, afterMap);
      if (snapshotMoved(beforeMap, afterMap)) return;
    }
  };

  const realClickNode = async (
    ref: NodeRef,
    kind: 'tap' | 'doubleTap' | 'secondaryTap',
    modifiers: readonly string[] | undefined,
    context: OperationContext,
  ): Promise<void> => {
    const { node, box } = await resolveVisibleNode(ref, kind, context);
    if (node.states?.disabled === true) {
      throw new EngineError(
        'NOT_ACTIONABLE',
        `node ${ref.id} (${node.role ?? 'element'}) is disabled: cannot ${kind}`,
        {
          retryable: false,
        },
      );
    }
    const point = centreOf(box);
    const callOptions = { signal: context.signal, timeoutMs: context.timeoutMs };

    // Audit rule 1 & 2: activate app first (inside hitTest) and verify hit element IS target or descendant.
    // Never silently fall back to AXPress / AXShowMenu if occluded!
    const hit = await driver.hitTest(currentTarget(), point, { ...callOptions, activate: true });
    const occlusion = checkTapOcclusion(hit, toTargetDescriptor(node), point);
    if (occlusion.occluded) {
      throw new EngineError('NOT_ACTIONABLE', occlusion.message, { retryable: false });
    }

    await driver.click(currentTarget(), point, {
      ...callOptions,
      activate: true,
      button: kind === 'secondaryTap' ? 'right' : 'left',
      clickCount: kind === 'doubleTap' ? 2 : 1,
      holdMs: TAP_HOLD_MS,
      modifiers,
    });
    await pause(FRAME_PAUSE_MS, context.signal);
  };

  const baseActions: readonly string[] = Array.isArray(base.actions) ? base.actions : [];
  const actions = [...new Set([...baseActions, ...MACOS_EXTRA_ACTIONS])];

  const { capabilities: _, ...restBase } = base;

  return defineEngine({
    ...restBase,
    actions,
    pointerActions: [...MACOS_POINTER_ACTIONS],
    observe: observeAndTrack,
    locate: locateAndTrack,
    session: base.session
      ? {
          ...base.session,
          async restart(context: OperationContext) {
            clearTracked();
            driver.close();
            return base.session.restart(context);
          },
        }
      : undefined,
    async endAttempt(context: any) {
      clearTracked();
      driver.close();
      return base.endAttempt?.(context);
    },
    async dispose(context: any) {
      clearTracked();
      driver.close();
      return base.dispose?.(context);
    },
    async perform(ref: NodeRef, action: LocatorAction, context: OperationContext) {
      if (!realInput) {
        return performAccessibilityAction(base, ref, action, context);
      }

      if (ref.id === ROOT_ID) {
        if (action.kind === 'swipe') {
          const view = await ensureViewport(context);
          await wheelAndSettle(centreOf({ x: 0, y: 0, ...view }), action.direction, action.momentum, view, context);
          return;
        }
        return performAccessibilityAction(base, ref, action, context);
      }

      switch (action.kind) {
        case 'tap':
        case 'doubleTap':
        case 'secondaryTap':
          await realClickNode(ref, action.kind, action.modifiers, context);
          return;
        case 'hover': {
          const { box } = await resolveVisibleNode(ref, 'hover', context);
          await driver.move(currentTarget(), centreOf(box), {
            signal: context.signal,
            timeoutMs: context.timeoutMs,
            activate: true,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        }
        case 'swipe': {
          const { box } = await resolveVisibleNode(ref, 'swipe', context);
          await wheelAndSettle(centreOf(box), action.direction, action.momentum, box, context);
          return;
        }
        case 'dragTo': {
          const from = await resolveVisibleNode(ref, 'dragTo', context);
          const to = await resolveVisibleNode(action.target, 'dragTo', context);
          await driver.drag(currentTarget(), centreOf(from.box), centreOf(to.box), {
            durationMs: DEFAULT_SWIPE_MS,
            holdMs: DRAG_HOLD_MS,
            signal: context.signal,
            timeoutMs: context.timeoutMs,
            activate: true,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        }
        default:
          // Accessibility actions (`fill`, `clear`, `check`, `uncheck`, `focus`, `selectOption`,
          // `scrollIntoView`, `press`) remain separate explicit calls on the base desktop engine.
          return performAccessibilityAction(base, ref, action, context);
      }
    },
    async performAt(point: ViewportPoint, action: PointerAction, context: OperationContext) {
      const callOptions = { signal: context.signal, timeoutMs: context.timeoutMs, activate: true };
      const target = currentTarget();
      switch (action.kind) {
        case 'tap':
          await driver.click(target, point, {
            ...callOptions,
            button: 'left',
            clickCount: 1,
            holdMs: TAP_HOLD_MS,
            modifiers: action.modifiers,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        case 'doubleTap':
          await driver.click(target, point, {
            ...callOptions,
            button: 'left',
            clickCount: 2,
            holdMs: TAP_HOLD_MS,
            modifiers: action.modifiers,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        case 'secondaryTap':
          await driver.click(target, point, {
            ...callOptions,
            button: 'right',
            clickCount: 1,
            holdMs: TAP_HOLD_MS,
            modifiers: action.modifiers,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        case 'hover':
          await driver.move(target, point, callOptions);
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        case 'swipe': {
          const view = await ensureViewport(context);
          await wheelAndSettle(point, action.direction, action.momentum, view, context);
          return;
        }
        case 'swipeTo':
          await driver.drag(target, point, action.target, {
            ...callOptions,
            durationMs: action.durationMs ?? DEFAULT_SWIPE_MS,
            holdMs: 0,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        case 'dragTo':
          await driver.drag(target, point, action.target, {
            ...callOptions,
            durationMs: DEFAULT_SWIPE_MS,
            holdMs: DRAG_HOLD_MS,
          });
          await pause(FRAME_PAUSE_MS, context.signal);
          return;
        default:
          throw new EngineError('UNSUPPORTED_CAPABILITY', action.kind, { retryable: false });
      }
    },
  } as any);
}
