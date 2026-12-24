// Where the native dump and Chromium's do not say the same thing about the same screen, before they
// are compared: the cut at the screen's edge, the boxes of invisible views, and the window that a
// Modal fills around an embedded root. Pure functions over the dumps; none of them has a tolerance
// of its own, except the device px that the host's own dump rounds by.

type Rect = number[];
export interface DumpNode {
  path: string;
  rect: Rect;
  coreRect?: Rect;
  visibleRect?: Rect;
  viewFrame?: Rect;
  clip?: Rect | null;
  clipRect?: Rect | null;
  alpha?: number;
  inWindow?: boolean;
  isHidden?: boolean;
  inPresentedWindow?: boolean;
  unseen?: boolean;
}
interface NativeDump {
  scale: number;
  viewport: number[];
  window?: number[];
  viewportInWindow?: Rect;
}
interface Page {
  viewport?: number[];
  scroll?: number[];
}

/** The part of `rect` inside `box`; without any size when they do not meet. */
export function cutTo(rect: Rect, box: Rect): Rect {
  const x = Math.max(rect[0], box[0]),
    y = Math.max(rect[1], box[1]);
  const width = Math.min(rect[0] + rect[2], box[0] + box[2]) - x,
    height = Math.min(rect[1] + rect[3], box[1] + box[3]) - y;
  return [x, y, Math.max(0, width), Math.max(0, height)];
}

/** The part of the page that the capture shows, in page coordinates. Null when a dump does not say. */
export function shownPage(native: Page, web: Page): Rect | null {
  if (!native.viewport || !web.viewport) return null;
  const [x, y] = web.scroll ?? [0, 0];
  // Chromium takes whole px only, so one of the two can be up to half a px longer.
  return [x, y, Math.min(native.viewport[0], web.viewport[0]), Math.min(native.viewport[1], web.viewport[1])];
}

/**
 * The visible part of one box on both sides, cut at the same edge of the screen. A host reports what
 * its window shows; Chromium's dump cuts at the overflow ancestors only. `page`: `shownPage`.
 */
export function visibleParts(native: Rect, web: Rect, page: Rect | null) {
  return page ? { native: cutTo(native, page), web: cutTo(web, page) } : { native, web };
}

/** Whether a Modal of this dump fills the window around a root that is smaller than it. */
export function windowAround(dump: NativeDump, nodes: DumpNode[]) {
  const [window, root] = [dump.window, dump.viewportInWindow];
  if (!window || !root || !nodes.some((n) => n.inPresentedWindow)) return null;
  const same = root[0] === 0 && root[1] === 0 && root[2] === window[0] && root[3] === window[1];
  return same ? null : { window, root };
}

/** The nodes in page coordinates: what a Modal presents is measured from the window's corner. */
export function inPage<N extends DumpNode>(nodes: N[], around: ReturnType<typeof windowAround>): N[] {
  if (!around) return nodes;
  const [x, y] = around.root;
  const move = (rect: Rect) => [rect[0] - x, rect[1] - y, rect[2], rect[3]];
  return nodes.map((n) => {
    // A view that shows nothing has no place either: its empty box stays as the host reports it.
    if (!n.inPresentedWindow || !(n.rect[2] || n.rect[3])) return n;
    const moved = { ...n, rect: move(n.rect) };
    for (const field of ['coreRect', 'visibleRect', 'clip', 'clipRect'] as const) {
      const rect = n[field];
      if (rect) moved[field] = move(rect);
    }
    return moved;
  });
}

/**
 * An invisible view (opacity 0) has a box, and Chromium reports it; the iOS dump reports none, and
 * the box beside it. Only where Chromium does not show the element either: a view that native hides
 * and Chromium shows keeps its empty box, and fails. `nodes`: after `inPage`. `scroll`: how far the cell
 * scrolled Chromium's page; the dump does not say how far the host's is, and a page elsewhere fails here.
 */
export function withUnseenBoxes<N extends DumpNode>(
  nodes: N[],
  web: { nodes: DumpNode[]; scroll?: number[] },
  dump: NativeDump,
): N[] {
  const root = dump.viewportInWindow;
  if (!root) return nodes;
  const unseen = new Set(web.nodes.filter((n) => n.unseen).map((n) => n.path));
  return nodes.map((n) => {
    const invisible = n.inWindow === true && !n.isHidden && n.alpha !== undefined && n.alpha <= 0.001;
    if (!invisible || !unseen.has(n.path) || !n.viewFrame || !n.coreRect || n.rect[2] || n.rect[3]) return n;
    // The view's place in the window, in page coordinates; what a Modal presents does not scroll with the page.
    const [left, top] = (!n.inPresentedWindow && web.scroll) || [0, 0];
    const frame = [n.viewFrame[0] - root[0] + left, n.viewFrame[1] - root[1] + top, n.viewFrame[2], n.viewFrame[3]];
    const core = n.inPresentedWindow
      ? [n.coreRect[0] - root[0], n.coreRect[1] - root[1], ...n.coreRect.slice(2)]
      : n.coreRect;
    // As the host does for a visible view: the core's box, unless the view is somewhere else.
    const edges = [0, 1].flatMap((i) => [frame[i] - core[i], frame[i] + frame[i + 2] - core[i] - core[i + 2]]);
    const placed = edges.every((d) => Math.abs(d) <= 1 / dump.scale + 0.01);
    // It shows nothing, so there is no visible part to compare.
    return { ...n, rect: placed ? core : frame, visibleRect: undefined };
  });
}
