// Pure border-box & parent-relative layout listener measurement and deduplication helpers.

export function sameLayoutBox(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

export function readParentLayoutBox(bn, rec, local) {
  const frame = typeof bn.layoutFrame === 'function' ? bn.layoutFrame(rec.handle) : null;
  if (frame) {
    return {
      x: Number(frame.x) || 0,
      y: Number(frame.y) || 0,
      width: Number(frame.width) || 0,
      height: Number(frame.height) || 0,
    };
  }
  const readRect = typeof bn.localRect === 'function' ? bn.localRect : bn.rect;
  const pr = rec.parent?.handle && typeof readRect === 'function' ? readRect(rec.parent.handle) : null;
  return {
    x: pr ? local.x - (Number(pr.x) || 0) : local.x,
    y: pr ? local.y - (Number(pr.y) || 0) : local.y,
    width: local.width,
    height: local.height,
  };
}

export function flushNodeLayoutListeners({ bn, layoutListeners, root, boundElementFn, isDisposed }) {
  if (layoutListeners.size === 0 || !root) return;
  const hasLocalRect = typeof bn.localRect === 'function';
  const readLocal = hasLocalRect ? bn.localRect : typeof bn.rect === 'function' ? bn.rect : null;
  const hasLayoutFrame = typeof bn.layoutFrame === 'function';
  if (!readLocal && !hasLayoutFrame) return;
  // Query rootWindowOrigin lazily at most once per flush, and only when at least one non-modal
  // `layout` box actually changed in root-local coordinates (0 JNI calls when unchanged).
  let originX = 0;
  let originY = 0;
  let originRead = false;
  for (const rec of [...layoutListeners]) {
    if (rec.destroyed || !rec.handle) continue;
    const set = rec.listeners?.get('layout');
    const parentSet = rec.listeners?.get('parentlayout');
    if (!set && !parentSet) continue;
    let x = 0;
    let y = 0;
    let width = 0;
    let height = 0;
    let hasBox = false;
    if (set || !hasLayoutFrame) {
      if (!readLocal) continue;
      const r = readLocal(rec.handle);
      if (!r) continue;
      x = Number(r.x) || 0;
      y = Number(r.y) || 0;
      width = Number(r.width) || 0;
      height = Number(r.height) || 0;
      hasBox = true;
    }
    if (set && hasBox && (width > 0 || height > 0)) {
      const prev = rec.lastLayout;
      if (!prev || prev.x !== x || prev.y !== y || prev.width !== width || prev.height !== height) {
        const inModal = hasLocalRect && typeof bn.isInModal === 'function' && Boolean(bn.isInModal(rec.handle));
        let wx = x;
        let wy = y;
        if (hasLocalRect && !inModal) {
          if (!originRead) {
            const o = typeof bn.rootWindowOrigin === 'function' ? bn.rootWindowOrigin() : null;
            originX = Number(o?.x) || 0;
            originY = Number(o?.y) || 0;
            originRead = true;
          }
          wx += originX;
          wy += originY;
        }
        const delivered = { x: wx, y: wy, width, height };
        let allDelivered = true;
        // `rootTop`: the root's window top included in `y` (listPageTop takes it out again).
        const ev = { x: wx, y: wy, width, height, rootTop: wy - y, nativeEvent: { layout: delivered } };
        for (const lid of [...set]) {
          try {
            root.dispatchEvent(lid, ev);
          } catch {
            allDelivered = false;
          }
          if (isDisposed()) return;
        }
        if (allDelivered) rec.lastLayout = { x, y, width, height };
      }
    }
    if (parentSet) {
      const frame = hasLayoutFrame ? bn.layoutFrame(rec.handle) : null;
      let relX;
      let relY;
      let relW;
      let relH;
      if (frame) {
        relX = Number(frame.x) || 0;
        relY = Number(frame.y) || 0;
        relW = Number(frame.width) || 0;
        relH = Number(frame.height) || 0;
      } else {
        const rel = readParentLayoutBox(bn, rec, { x, y, width, height });
        relX = rel.x;
        relY = rel.y;
        relW = rel.width;
        relH = rel.height;
      }
      if (relW > 0 || relH > 0) {
        const prevParent = rec.lastParentLayout;
        if (
          !prevParent ||
          prevParent.x !== relX ||
          prevParent.y !== relY ||
          prevParent.width !== relW ||
          prevParent.height !== relH
        ) {
          let allDelivered = true;
          const ev = {
            target: boundElementFn ? boundElementFn(rec.id) : null,
            x: relX,
            y: relY,
            width: relW,
            height: relH,
          };
          for (const lid of [...parentSet]) {
            try {
              root.dispatchEvent(lid, ev);
            } catch {
              allDelivered = false;
            }
            if (isDisposed()) return;
          }
          if (allDelivered) rec.lastParentLayout = { x: relX, y: relY, width: relW, height: relH };
        }
      }
    }
  }
}
