// A custom native view that holds elements of the app (codex-relay's ArrangementView): only what the
// view draws itself is the platform's. Its elements are compared as anywhere else on the page.
// Pure functions over the native dump.

import { EVERY_SIDE } from './mask-clip.ts';

type Rect = number[];
interface DumpNode {
  path: string;
  role?: string;
  rect: Rect;
  text?: string;
}

export const NATIVE_CONTAINER = 'nativeContainer';

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const isElement = (path: string) => !path.slice(path.lastIndexOf('/') + 1).startsWith('#');

/**
 * The nodes with the role `nativeContainer` for each `nativeView` that has elements below it in the dump.
 * One without them stays a `nativeView`: a leaf that is masked as a whole. So does every one in a dump
 * from before the core went on into them. The core folds the texts right below the view into the view's own
 * node; they have nodes of their own here, so the container has none, as an element with children on the web.
 */
export function withNativeContainers<N extends DumpNode>(nodes: N[]): N[] {
  const holders = new Set(nodes.filter((n) => isElement(n.path)).map((n) => parentOf(n.path)));
  if (!nodes.some((n) => n.role === 'nativeView' && holders.has(n.path))) return nodes;
  return nodes.map((n) =>
    n.role === 'nativeView' && holders.has(n.path) ? { ...n, role: NATIVE_CONTAINER, text: '' } : n,
  );
}

/** `from` without `box`: up to four rects that do not overlap. */
function without(from: Rect, box: Rect): Rect[] {
  const [left, top, right, bottom] = [from[0], from[1], from[0] + from[2], from[1] + from[3]];
  const x0 = Math.max(left, box[0]),
    y0 = Math.max(top, box[1]),
    x1 = Math.min(right, box[0] + box[2]),
    y1 = Math.min(bottom, box[1] + box[3]);
  if (!(x1 > x0 && y1 > y0)) return [from];
  return [
    [left, top, right - left, y0 - top],
    [left, y1, right - left, bottom - y1],
    [left, y0, x0 - left, y1 - y0],
    [x1, y0, right - x1, y1 - y0],
  ].filter((r) => r[2] > 0 && r[3] > 0);
}

/** What each of these views draws itself: its box without the boxes of its element children. */
export function containerMasks(nodes: DumpNode[]) {
  return nodes
    .filter((n) => n.role === NATIVE_CONTAINER)
    .flatMap((n) => {
      const children = nodes.filter((c) => parentOf(c.path) === n.path && isElement(c.path));
      const own = children.reduce((left, c) => left.flatMap((r) => without(r, c.rect)), [n.rect]);
      // `exact`: no margin, which would lie over the children.
      return own
        .filter((r) => r[2] > 0 && r[3] > 0)
        .map((rect) => ({ path: n.path, id: `${NATIVE_CONTAINER} ${n.path}`, rect, exact: EVERY_SIDE }));
    });
}

/** The elements below such views, by view: a fault in one of them is not new, it was behind the mask before. */
export function comparedInside(nodes: DumpNode[]) {
  return withNativeContainers(nodes)
    .filter((n) => n.role === NATIVE_CONTAINER)
    .map((n) => ({
      path: n.path,
      nodes: nodes.filter((c) => c.path.startsWith(`${n.path}/`) && isElement(c.path)).map((c) => c.path),
    }));
}
