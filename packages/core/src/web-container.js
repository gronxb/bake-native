// Browser container helpers shared by web renderers (@bake-native/react, @bake-native/octane).
// Keep embedded (brownfield) apps scoped to their host container while preserving full-page apps.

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

/**
 * Find the nearest ancestor element that scrolls vertically for `node`, or `null` when the
 * browser viewport (`window`) is the scrollport.
 *
 * Follows CSS Overflow 3 viewport propagation: overflow on `<html>`, or on `<body>` when `<html>`
 * has `overflow-y: visible` (or `body === document.scrollingElement`), scrolls `window` rather
 * than firing `scroll` on `body`.
 */
export function findScrollableAncestor(node) {
  if (!node) return null;
  const doc = node.ownerDocument ?? globalThis.document;
  const win = doc?.defaultView ?? globalThis.window;
  if (!doc || !win || typeof win.getComputedStyle !== 'function') return null;

  let fallback = null;
  let cur = parentOrHost(node);
  while (cur) {
    if (cur === doc.documentElement) break;
    const style = win.getComputedStyle(cur);
    if (cur === doc.body) {
      const rootOv = doc.documentElement ? win.getComputedStyle(doc.documentElement).overflowY : 'visible';
      if (cur === doc.scrollingElement || rootOv === 'visible') break;
    }
    if (isScrollableOverflow(style.overflowY)) {
      const ch = cur.clientHeight || 0;
      const sh = cur.scrollHeight || 0;
      if (sh > ch + 1) return cur;
      if (!fallback && ch > 0 && ch <= (win.innerHeight || Infinity)) fallback = cur;
    }
    if (style.position === 'fixed') break;
    cur = parentOrHost(cur);
  }
  return fallback;
}

/**
 * Measure a virtualized `<List>`'s scroll viewport (`top`, `y`, `height`) relative to `scroller`
 * (the list itself when `scrollInside`, an ancestor scrolling element, or `window`).
 */
export function readWebScrollViewport(node, scroller, winArg) {
  const win = winArg ?? node?.ownerDocument?.defaultView ?? globalThis.window;
  if (!node || !win) return { top: 0, y: 0, height: 0 };
  if (scroller === node) {
    return { top: 0, y: node.scrollTop || 0, height: node.clientHeight || 0 };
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
 * Subscribe a web `<List>` to its real vertical scroll container (itself, a scrolling ancestor
 * element, or `window`) plus resize notifications. Returns an unsubscribe function.
 */
export function observeWebListViewport(node, scrollInside, onChange) {
  if (!node) return () => {};
  const win = node.ownerDocument?.defaultView ?? globalThis.window;
  if (!win) return () => {};
  const scroller = scrollInside ? node : (findScrollableAncestor(node) ?? win);
  const read = () => onChange(readWebScrollViewport(node, scroller, win));
  read();
  scroller.addEventListener('scroll', read, { passive: true });
  win.addEventListener('resize', read);
  let ro;
  if (scroller !== win && typeof win.ResizeObserver === 'function') {
    ro = new win.ResizeObserver(read);
    ro.observe(scroller);
  }
  return () => {
    scroller.removeEventListener('scroll', read);
    win.removeEventListener('resize', read);
    ro?.disconnect();
  };
}

function inFlowContentHeight(el, win) {
  const style = win.getComputedStyle(el);
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  const elRect = el.getBoundingClientRect();
  const originTop = elRect.top + (el.clientTop || 0);
  let maxBottom = 0;
  let hasFlowChild = false;
  for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
    const cs = win.getComputedStyle(child);
    if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') continue;
    hasFlowChild = true;
    const rect = child.getBoundingClientRect();
    const marginBottom = parseFloat(cs.marginBottom) || 0;
    const bottom = rect.bottom + marginBottom - originTop;
    if (bottom > maxBottom) maxBottom = bottom;
  }
  return hasFlowChild ? maxBottom + padBottom : padTop + padBottom;
}

function resolveAncestorStackHeight(node, doc, win) {
  const nodeRect = node.getBoundingClientRect();
  let cur = parentOrHost(node);
  while (cur && cur !== doc.documentElement) {
    const style = win.getComputedStyle(cur);
    const clientHeight = cur.clientHeight || 0;
    if (clientHeight > 0) {
      const clipped =
        isScrollableOverflow(style.overflowY) || style.overflowY === 'hidden' || style.overflowY === 'clip';
      const overflowing = (cur.scrollHeight || 0) > clientHeight + 1;
      const contentH = inFlowContentHeight(cur, win);
      const hasExtraHeight = clientHeight > contentH + 1;
      const isBody = cur === doc.body;
      const viewportH = win.innerHeight || 0;
      const fitsViewport = viewportH <= 0 || clientHeight <= viewportH;
      const bounded = overflowing || (hasExtraHeight && (clipped || fitsViewport));
      if (bounded && (!isBody || clipped || (viewportH > 0 && clientHeight < viewportH))) {
        const curRect = cur.getBoundingClientRect();
        const padTop = parseFloat(style.paddingTop) || 0;
        const padBottom = parseFloat(style.paddingBottom) || 0;
        const innerHeight = Math.max(0, clientHeight - padTop - padBottom);
        const offsetTop = nodeRect.top - (curRect.top + (cur.clientTop || 0) + padTop);
        const remaining = offsetTop >= 0 && offsetTop < innerHeight ? innerHeight - offsetTop : innerHeight;
        if (remaining > 0) {
          return { height: `${Math.round(remaining * 100) / 100}px`, container: cur };
        }
      }
    }
    if (style.position === 'fixed') break;
    cur = parentOrHost(cur);
  }
  return { height: '100vh', container: null };
}

/**
 * Decide the CSS `height` for a web `<ScreenStack>`:
 * - `'100%'` when its parent already gives it a definite height (direct container mount,
 *   flex/grid slot, or `html, body, #root { height: 100% }`),
 * - `'<N>px'` when mounted inside an auto-height wrapper (such as `#root`) within a bounded host
 *   container,
 * - `'100vh'` only when no ancestor bounds the height (the app owns the whole browser page).
 *
 * Returns `null` when `node` is not laid out (e.g. inside `display: none`).
 */
export function resolveWebScreenStackHeight(node) {
  if (!node) return null;
  const doc = node.ownerDocument ?? globalThis.document;
  const win = doc?.defaultView ?? globalThis.window;
  if (!doc || !win || typeof win.getComputedStyle !== 'function') return null;
  if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) return null;

  const prevHeight = node.style.height;
  node.style.height = '100%';
  let result;
  try {
    if ((node.clientHeight || 0) > 0) {
      result = { height: '100%', container: null };
    } else {
      result = resolveAncestorStackHeight(node, doc, win);
    }
  } finally {
    node.style.height = prevHeight;
  }
  return result;
}

/**
 * Keep a web `<ScreenStack>` sized to its host container (or `'100vh'` for full-page apps),
 * updating automatically if the container or viewport resizes.
 */
export function observeWebScreenStackHeight(node, onHeight) {
  if (!node) return () => {};
  const win = node.ownerDocument?.defaultView ?? globalThis.window;
  if (!win) return () => {};
  let ro;
  let observed = null;
  let last;
  let measuring = false;

  const sync = () => {
    if (measuring) return;
    measuring = true;
    try {
      const resolved = resolveWebScreenStackHeight(node);
      if (!resolved) return;
      if (node.style.height !== resolved.height) node.style.height = resolved.height;
      if (resolved.height !== last) {
        last = resolved.height;
        onHeight(resolved.height);
      }
      const nextObserved = resolved.container ?? node.parentElement ?? null;
      if (nextObserved !== observed) {
        ro?.disconnect();
        ro = undefined;
        observed = nextObserved;
        if (observed && typeof win.ResizeObserver === 'function') {
          ro = new win.ResizeObserver(sync);
          ro.observe(observed);
        }
      }
    } finally {
      measuring = false;
    }
  };

  sync();
  win.addEventListener('resize', sync);
  return () => {
    win.removeEventListener('resize', sync);
    ro?.disconnect();
  };
}
