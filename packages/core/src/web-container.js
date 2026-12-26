import { watchListUse } from './web-list-use.js';
import { keepTabOrder } from './web-tab-order.js';

// Browser container helpers shared by web renderers (@bake-native/react, @bake-native/octane).
// Uses only node.ownerDocument / defaultView (never globalThis.window/document) so native
// fail-closed builds stay clean and iframe realms work accurately.

import { offsetForRows } from './list-place.js';

/** Per CSS Overflow Level 3, values that establish a user-scrollable Y scrollport. */
export function isScrollableOverflow(value) {
  return value === 'auto' || value === 'scroll' || value === 'overlay';
}

function parentOrHost(el) {
  if (!el) return null;
  if (el.parentElement) return el.parentElement;
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  return root && root.host ? root.host : null;
}

function isViewportPropagatedBody(el, doc, win) {
  if (el !== doc.body) return false;
  const rootOv = doc.documentElement ? win.getComputedStyle(doc.documentElement).overflowY : 'visible';
  return el === doc.scrollingElement || rootOv === 'visible';
}

/**
 * Find the nearest ancestor element that actively scrolls vertically for `node`
 * (`overflow-y: auto | scroll | overlay` and `scrollHeight > clientHeight + 1`),
 * or `null` when the browser viewport (`window`) is the scrollport.
 *
 * Follows CSS Overflow 3 viewport propagation on `<html>` / `<body>` and skips non-overflowing
 * wrappers (such as an `overflow-x: auto` box whose computed `overflow-y` becomes `auto`).
 */
export function findScrollableAncestor(node) {
  if (!node) return null;
  const doc = node.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || !win || typeof win.getComputedStyle !== 'function') return null;

  let cur = parentOrHost(node);
  while (cur) {
    if (cur === doc.documentElement) break;
    const style = win.getComputedStyle(cur);
    if (isViewportPropagatedBody(cur, doc, win)) break;
    if (isScrollableOverflow(style.overflowY) && (cur.scrollHeight || 0) > (cur.clientHeight || 0) + 1) {
      return cur;
    }
    if (style.position === 'fixed') break;
    cur = parentOrHost(cur);
  }
  return null;
}

function collectScrollCandidates(node, doc, win) {
  const out = [];
  let cur = parentOrHost(node);
  while (cur) {
    if (cur === doc.documentElement) break;
    const style = win.getComputedStyle(cur);
    if (isViewportPropagatedBody(cur, doc, win)) break;
    if (isScrollableOverflow(style.overflowY)) out.push(cur);
    if (style.position === 'fixed') break;
    cur = parentOrHost(cur);
  }
  return out;
}

/** The padding above and below the rows of a List that scrolls inside itself, in px. */
export function readWebListPadding(node) {
  const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node);
  return { above: parseFloat(style?.paddingTop) || 0, below: parseFloat(style?.paddingBottom) || 0 };
}

/** Gives a timeline layout the viewport and the padding that its element has now. Whether one of them changed. */
export function syncTimelineViewport(node, layout) {
  const height = node.clientHeight || 0;
  const { above, below } = readWebListPadding(node);
  if (height === layout.viewportHeight && above === layout.paddingTop && below === layout.paddingBottom) return false;
  layout.setViewport(height, above, below);
  return true;
}

/**
 * Measure a virtualized `<List>`'s scroll viewport (`top`, `y`, `height`) relative to `scroller`
 * (the list itself when `scrollInside`, an ancestor scrolling element, or `window`).
 */
export function readWebScrollViewport(node, scroller, winArg) {
  const win = winArg ?? node?.ownerDocument?.defaultView;
  if (!node || !win) return { top: 0, y: 0, height: 0 };
  if (scroller === node) {
    return { top: readWebListPadding(node).above, y: node.scrollTop || 0, height: node.clientHeight || 0 };
  }
  if (!scroller || scroller === win) {
    const y = win.scrollY || 0;
    return {
      top: node.getBoundingClientRect().top + y,
      y,
      height: win.innerHeight || 0,
    };
  }
  const nodeRect = node.getBoundingClientRect();
  const scrollerRect = scroller.getBoundingClientRect();
  const y = scroller.scrollTop || 0;
  return {
    top: nodeRect.top - scrollerRect.top - (scroller.clientTop || 0) + y,
    y,
    height: scroller.clientHeight || 0,
  };
}

/**
 * Observe a web `<List>`'s active vertical scroll container and re-resolve it whenever the list's
 * total height or an enclosing scroll candidate resizes. Moves the `scroll` listener only when the
 * resolved scroll container actually changes. Until `disconnect`, Tab also meets the rows in their order,
 * and the slots of `pool` are not put in order while a row is in use.
 */
export function createWebListViewportObserver(node, scrollInside, onChange, pool) {
  const noop = { sync() {}, showRows() {}, disconnect() {} };
  if (!node) return noop;
  const doc = node.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || !win) return noop;

  let currentScroller = null;
  let disconnected = false;
  let ro;
  let rows = null;
  let seen = null;
  const observed = new Set();
  const releaseTab = keepTabOrder(node);
  const use = pool && watchListUse(node);
  pool?.waitWhile(use.inUse);

  const read = () => {
    if (disconnected || !currentScroller) return;
    seen = readWebScrollViewport(node, currentScroller, win);
    onChange(seen);
  };

  const refreshResizeTargets = () => {
    if (!ro) return;
    const nextTargets = new Set([node]);
    if (!scrollInside) {
      for (const el of collectScrollCandidates(node, doc, win)) nextTargets.add(el);
    }
    for (const el of observed) {
      if (!nextTargets.has(el)) {
        ro.unobserve?.(el);
        observed.delete(el);
      }
    }
    for (const el of nextTargets) {
      if (!observed.has(el)) {
        ro.observe(el);
        observed.add(el);
      }
    }
  };

  const sync = () => {
    if (disconnected) return;
    const next = scrollInside ? node : (findScrollableAncestor(node) ?? win);
    if (next !== currentScroller) {
      currentScroller?.removeEventListener('scroll', read);
      currentScroller = next;
      currentScroller.addEventListener('scroll', read, { passive: true });
    }
    refreshResizeTargets();
    read();
  };

  /** The list shows `data` now. In its own scroll area the reader stays with the rows on the screen;
   * Chromium does not see to that, because the rows are placed absolutely. */
  const showRows = (data, keyOf, itemHeight) => {
    if (scrollInside && rows && seen && !disconnected) {
      // Content that got shorter has already cut the offset. The last reading is from before.
      const cut = node.scrollTop >= node.scrollHeight - node.clientHeight;
      const from = cut ? Math.max(node.scrollTop, seen.y) : node.scrollTop;
      const { above, below } = readWebListPadding(node);
      const to = offsetForRows(rows, data, keyOf, itemHeight, from, node.clientHeight, above, below);
      if (Math.abs(node.scrollTop - to) > 0.5) node.scrollTop = to;
    }
    rows = data;
    sync();
  };

  if (typeof win.ResizeObserver === 'function') {
    ro = new win.ResizeObserver(sync);
  }
  sync();
  win.addEventListener('resize', sync);

  return {
    sync,
    showRows,
    disconnect() {
      if (disconnected) return;
      disconnected = true;
      releaseTab();
      use?.release();
      pool?.waitWhile();
      currentScroller?.removeEventListener('scroll', read);
      currentScroller = null;
      win.removeEventListener('resize', sync);
      ro?.disconnect();
      observed.clear();
    },
  };
}

/**
 * Decide the CSS `height` for a web `<ScreenStack>`:
 * - `'100%'` when its parent has a definite height (standard CSS percentage sizing),
 * - `'100vh'` (minus any sibling `.bake-ui-tabbar-space` height) when the parent is auto-height.
 *
 * Returns `null` when `node` is not laid out (e.g. inside `display: none`).
 */
export function resolveWebScreenStackHeight(node) {
  if (!node) return null;
  const doc = node.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || !win) return null;
  if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) return null;

  const prevHeight = node.style.height;
  node.style.height = '100%';
  let definite = false;
  try {
    definite = (node.clientHeight || 0) > 0;
  } finally {
    node.style.height = prevHeight;
  }
  if (definite) return '100%';

  let tabBarSpace = 0;
  const parent = node.parentElement;
  if (parent) {
    for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
      if (child !== node && child.classList?.contains('bake-ui-tabbar-space')) {
        tabBarSpace += child.offsetHeight || child.clientHeight || 0;
      }
    }
  }
  return tabBarSpace > 0 ? `calc(100vh - ${tabBarSpace}px)` : '100vh';
}

/**
 * Keep a web `<ScreenStack>` sized to its parent (`100%` when definite, `100vh` fallback
 * otherwise), re-checking when the parent or viewport resizes.
 */
export function observeWebScreenStackHeight(node, onHeight) {
  if (!node) return () => {};
  const win = node.ownerDocument?.defaultView;
  if (!win) return () => {};
  let ro;
  let last;
  let measuring = false;

  const sync = () => {
    if (measuring) return;
    measuring = true;
    try {
      const next = resolveWebScreenStackHeight(node);
      if (!next) return;
      if (node.style.height !== next) node.style.height = next;
      if (next !== last) {
        last = next;
        onHeight(next);
      }
    } finally {
      measuring = false;
    }
  };

  sync();
  win.addEventListener('resize', sync);
  if (node.parentElement && typeof win.ResizeObserver === 'function') {
    ro = new win.ResizeObserver(sync);
    ro.observe(node.parentElement);
  }
  return () => {
    win.removeEventListener('resize', sync);
    ro?.disconnect();
  };
}
