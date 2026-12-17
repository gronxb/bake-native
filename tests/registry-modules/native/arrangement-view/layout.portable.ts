import type { ArrangementLayout, ArrangementOptions, Geometry, Rect, SystemLayout } from './types';

export function flatSystem(width = 0, height = 0): SystemLayout {
  return { width, height, safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    folds: [], occlusions: [], horizontalSizeClass: null, verticalBarEdge: null };
}

const ARRANGEMENTS = new Set(['split', 'overlay']);
const AXES = new Set(['horizontal', 'vertical', 'both']);
const PRIMARY_EDGES = new Set(['leading', 'trailing', 'top', 'bottom']);
const HINGE_POLICIES = new Set(['avoidSeparating', 'alwaysAvoid', 'neverAvoid']);

export function payload(options: ArrangementOptions) {
  const { arrangement = 'split', axes = 'both', primaryEdge = 'leading',
    hingePolicy = 'avoidSeparating', hingeGap = 24 } = options;
  if (!ARRANGEMENTS.has(arrangement)) throw new RangeError(`invalid arrangement: ${String(arrangement)}`);
  if (!AXES.has(axes)) throw new RangeError(`invalid axes: ${String(axes)}`);
  if (!PRIMARY_EDGES.has(primaryEdge)) throw new RangeError(`invalid primaryEdge: ${String(primaryEdge)}`);
  if (!HINGE_POLICIES.has(hingePolicy)) throw new RangeError(`invalid hingePolicy: ${String(hingePolicy)}`);
  if (!Number.isFinite(hingeGap) || hingeGap < 0) throw new RangeError('hingeGap must be a nonnegative number');
  return { arrangement, axes, primaryEdge, hingePolicy, hingeGap };
}

// Desktop, browser and older UIKit. Keep a hidden pane mounted in a compact split.
export function flatGeometry(system: SystemLayout, options: ArrangementOptions, rtl = false): Geometry {
  const { arrangement, axes, primaryEdge } = payload(options);
  const { width, height } = system;
  const primary = { x: 0, y: 0, width, height };
  const base = { system, primary, hingeSplit: false };
  if (arrangement === 'overlay') return { ...base, secondary: { ...primary } };
  const horizontal = axes === 'horizontal' || (axes === 'both' && width >= height);
  if ((horizontal ? width : height) < 600) return { ...base, secondary: null };
  const secondary = { ...primary };
  if (horizontal) {
    primary.width = secondary.width = width / 2;
    ((primaryEdge === 'trailing') !== rtl ? primary : secondary).x = width / 2;
  } else {
    primary.height = secondary.height = height / 2;
    (primaryEdge === 'bottom' ? primary : secondary).y = height / 2;
  }
  return { ...base, secondary };
}

export function arrangementLayout({ primary: a, secondary: b, hingeSplit }: Geometry): ArrangementLayout {
  const horizontalSplit = !!b && a.width > 0 && b.width > 0 && (a.x + a.width <= b.x || b.x + b.width <= a.x);
  const verticalSplit = !!b && a.height > 0 && b.height > 0 && (a.y + a.height <= b.y || b.y + b.height <= a.y);
  const axis = horizontalSplit ? 'horizontal' : verticalSplit ? 'vertical' : null;
  return { axis, secondaryVisible: !!b, isOverlapping: !!b && !axis, hingeSplit: !!axis && hingeSplit };
}

export function paneStyle(
  rect: Rect | null,
  front: boolean,
  container?: { width: number; height: number },
) {
  // Fill the container with 100% before the first onLayout (0x0 baked snapshot) and whenever a
  // pane covers the full container (single-pane or flat overlay), avoiding a blank frame-0 flash.
  const fillsContainer =
    rect !== null &&
    rect.x === 0 &&
    rect.y === 0 &&
    ((rect.width === 0 &&
      rect.height === 0 &&
      (!container || (container.width === 0 && container.height === 0))) ||
      (container !== undefined &&
        container.width > 0 &&
        container.height > 0 &&
        rect.width === container.width &&
        rect.height === container.height));
  return {
    position: 'absolute' as const, overflow: 'hidden' as const,
    left: rect?.x ?? 0, top: rect?.y ?? 0,
    width: fillsContainer ? ('100%' as const) : (rect?.width ?? 0),
    height: fillsContainer ? ('100%' as const) : (rect?.height ?? 0),
    // The host indexes mounted children. Removing the first would move the second into its slot.
    display: 'flex' as const,
    zIndex: front ? 1 : 0, opacity: rect ? 1 : 0,
    pointerEvents: rect ? 'auto' as const : 'none' as const,
  };
}

export function decodeGeometry(event: { snapshot: string }): Geometry {
  const parsed = JSON.parse(event.snapshot) as Partial<Geometry> | null;
  if (!parsed || typeof parsed !== 'object' || !parsed.system || !parsed.primary) {
    throw new TypeError('invalid ArrangementView geometry snapshot');
  }
  return parsed as Geometry;
}
