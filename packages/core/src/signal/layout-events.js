// Pure border-box & parent-relative layout listener measurement and deduplication helpers.

export function sameLayoutBox(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

export function readParentLayoutBox(bn, rec, painted) {
  const frame = typeof bn.layoutFrame === 'function' ? bn.layoutFrame(rec.handle) : null;
  if (frame) {
    return {
      x: Number(frame.x) || 0,
      y: Number(frame.y) || 0,
      width: Number(frame.width) || 0,
      height: Number(frame.height) || 0,
    };
  }
  const pr = rec.parent?.handle ? bn.rect(rec.parent.handle) : null;
  return {
    x: pr ? painted.x - (Number(pr.x) || 0) : painted.x,
    y: pr ? painted.y - (Number(pr.y) || 0) : painted.y,
    width: painted.width,
    height: painted.height,
  };
}

export function flushNodeLayoutListeners({ bn, layoutListeners, root, boundElementFn, isDisposed }) {
  if (layoutListeners.size === 0 || !root) return;
  const hasRect = typeof bn.rect === 'function';
  const hasLayoutFrame = typeof bn.layoutFrame === 'function';
  if (!hasRect && !hasLayoutFrame) return;
  for (const rec of [...layoutListeners]) {
    if (rec.destroyed || !rec.handle) continue;
    const set = rec.listeners?.get('layout');
    const parentSet = rec.listeners?.get('parentlayout');
    if (!set && !parentSet) continue;
    let painted = null;
    if (set || !hasLayoutFrame) {
      if (!hasRect) continue;
      const r = bn.rect(rec.handle);
      if (!r) continue;
      painted = {
        x: Number(r.x) || 0,
        y: Number(r.y) || 0,
        width: Number(r.width) || 0,
        height: Number(r.height) || 0,
      };
    }
    if (set && painted && (painted.width > 0 || painted.height > 0) && !sameLayoutBox(rec.lastLayout, painted)) {
      let allDelivered = true;
      const ev = { ...painted, nativeEvent: { layout: painted } };
      for (const lid of [...set]) {
        try {
          root.dispatchEvent(lid, ev);
        } catch {
          allDelivered = false;
        }
        if (isDisposed()) return;
      }
      if (allDelivered) rec.lastLayout = painted;
    }
    if (parentSet) {
      const rel = readParentLayoutBox(bn, rec, painted);
      if ((rel.width > 0 || rel.height > 0) && !sameLayoutBox(rec.lastParentLayout, rel)) {
        let allDelivered = true;
        const ev = { target: boundElementFn ? boundElementFn(rec.id) : null, ...rel };
        for (const lid of [...parentSet]) {
          try {
            root.dispatchEvent(lid, ev);
          } catch {
            allDelivered = false;
          }
          if (isDisposed()) return;
        }
        if (allDelivered) rec.lastParentLayout = rel;
      }
    }
  }
}
