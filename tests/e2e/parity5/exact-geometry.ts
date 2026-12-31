// The native layout dump and web.ts both report document-space bounds, including
// ancestor transforms. A parent-relative, untransformed layoutFrame is not a rect.
import { withNativeContainers } from './native-container.ts';

interface NodeBox {
  path: string;
  sel?: string;
  role?: string;
  rect: number[];
  clip?: number[] | null;
  clipRect?: number[] | null;
  transform?: number[];
  transformed?: boolean;
  hasTransform?: boolean;
}

export interface Difference {
  path: string;
  sel?: string;
  field: string;
  native: unknown;
  web: unknown;
}

/** How far apart the two values are in CSS px. Infinity for what is no distance: a missing clip, a transform. */
export function distanceInPx({ field, native, web }: Difference) {
  // A stored report has null where the dump had NaN, and Number(null) is 0.
  if (!/^(rect|clip|clipRect)\./.test(field) || !Number.isFinite(native) || !Number.isFinite(web)) return Infinity;
  return Math.abs((native as number) - (web as number));
}

/**
 * The paths of the boxes that differ, by their largest difference: more than half a CSS px, or less.
 * Both fail the cell. What is no distance in px (a missing clip, a transform) counts as more.
 */
export function boxesByDistance(differences: Difference[]) {
  const furthest = new Map<string, number>();
  for (const d of differences) furthest.set(d.path, Math.max(furthest.get(d.path) ?? 0, distanceInPx(d)));
  const paths = [...furthest.keys()];
  const over = (path: string) => furthest.get(path)! > 0.5;
  return { over: paths.filter(over), under: paths.filter((path) => !over(path)) };
}

export function exactGeometry(native: NodeBox[], web: NodeBox[], platformRoles: ReadonlySet<string>) {
  const byPath = new Map(web.map((n) => [n.path, n]));
  const platform = new Set(
    withNativeContainers(native)
      .filter((n) => platformRoles.has(n.role ?? ''))
      .map((n) => n.path),
  );
  const differences: Difference[] = [];
  let compared = 0;
  for (const n of native) {
    // Anonymous text and platform subtrees have no corresponding DOM nodes.
    // compareTrees checks unmatched paths and tags, including extra DOM nodes.
    if (n.path.includes('#')) continue;
    let parent = n.path;
    while (parent.includes('/')) {
      parent = parent.slice(0, parent.lastIndexOf('/'));
      if (platform.has(parent)) break;
    }
    if (parent !== n.path && platform.has(parent)) continue;
    const w = byPath.get(n.path);
    if (!w) continue;
    compared++;
    const diff = (field: string, a: unknown, b: unknown) =>
      differences.push({ path: n.path, sel: w.sel, field, native: a, web: b });
    const vector = (field: string, a: number[] | null | undefined, b: number[] | null | undefined) => {
      if (
        !Array.isArray(a) ||
        !Array.isArray(b) ||
        a.length !== b.length ||
        (field === 'transform' ? ![6, 16].includes(a.length) : a.length !== 4)
      ) {
        diff(field, a, b);
        return;
      }
      a.forEach((v, i) => {
        if (!Number.isFinite(v) || v !== b[i])
          diff(field === 'transform' ? `transform[${i}]` : field + '.' + ['x', 'y', 'width', 'height'][i], v, b[i]);
      });
    };
    vector('rect', n.rect, w.rect);
    if ('clipRect' in n && (n.clipRect !== null || w.clipRect !== null)) vector('clipRect', n.clipRect, w.clipRect);
    if ('clip' in n && (n.clip !== null || w.clip != null)) vector('clip', n.clip, w.clip);
    if ('transform' in n) vector('transform', n.transform, w.transform);
    const transformed = w.hasTransform ?? !!w.transformed;
    if (!!n.transformed !== transformed) diff('transformed', !!n.transformed, transformed);
  }
  return {
    compared,
    differences,
    boxes: boxesByDistance(differences),
    ok: compared > 0 && differences.length === 0,
  };
}
