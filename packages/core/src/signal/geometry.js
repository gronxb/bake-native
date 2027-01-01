// CSSOM View box geometry reads over __bn.* handles (bounding rect, offset/client metrics, scroll size/offset).

const ZERO_RECT = { x: 0, y: 0, width: 0, height: 0 };

export function createGeometryReader({ bn, nodes, byKey, rootRec }) {
  function getRect(id) {
    const rec = nodes.get(id);
    if (!rec?.handle || typeof bn.rect !== 'function') return { ...ZERO_RECT };
    return bn.rect(rec.handle) || { ...ZERO_RECT };
  }

  function measureInWindow(id) {
    const rec = nodes.get(id);
    if (!rec || rec.destroyed || !rec.handle || (rec !== rootRec && rec.parent === null)) {
      return { ...ZERO_RECT };
    }
    if (typeof bn.measureInWindow === 'function') {
      return bn.measureInWindow(rec.handle) || { ...ZERO_RECT };
    }
    return getRect(id);
  }

  function getOffsetMetrics(id) {
    const rec = nodes.get(id);
    if (rec?.handle && typeof bn.offsetMetrics === 'function') {
      const m = bn.offsetMetrics(rec.handle);
      if (m) {
        const parentRec = m.parentKey ? byKey.get(m.parentKey) : null;
        return {
          left: Number(m.left) || 0,
          top: Number(m.top) || 0,
          width: Number(m.width) || 0,
          height: Number(m.height) || 0,
          clientLeft: Number(m.clientLeft) || 0,
          clientTop: Number(m.clientTop) || 0,
          clientWidth: Number(m.clientWidth) || 0,
          clientHeight: Number(m.clientHeight) || 0,
          parentId: parentRec && !parentRec.destroyed ? parentRec.id : NaN,
        };
      }
    }
    const r = getRect(id);
    return {
      left: r.x,
      top: r.y,
      width: r.width,
      height: r.height,
      clientLeft: 0,
      clientTop: 0,
      clientWidth: r.width,
      clientHeight: r.height,
      parentId: NaN,
    };
  }

  // scrollWidth / scrollHeight from the core's layout (the box's own size where it has none).
  function getScrollSize(id) {
    const rec = nodes.get(id);
    if (rec?.handle && typeof bn.scrollSize === 'function') {
      const s = bn.scrollSize(rec.handle);
      if (s) return s;
    }
    const r = getRect(id);
    return { width: r.width, height: r.height };
  }

  // scrollLeft / scrollTop from the core, which knows them also without an event. A core from before that gives none.
  function getScrollOffset(id, size = getScrollSize(id)) {
    if (size.x !== undefined) return { x: size.x, y: size.y };
    const rec = nodes.get(id);
    return { x: rec?.scrollLeft || 0, y: rec?.scrollTop || 0 };
  }

  // 17-slot layout record for `__bakeElement(0, id)` / `element-api.js`:
  // [0..3] boundingClientRect, [4..7] offset*, [8..11] client*, [12..13] scroll*, [14..15] scrollSize, [16] offsetParent id.
  function readElementGeometry(id) {
    const rec = nodes.get(id);
    if (rec?.handle && typeof bn.elementGeometry === 'function') {
      const g = bn.elementGeometry(rec.handle);
      const parent = g[16] ? byKey.get(g[16]) : null;
      g[16] = parent && !parent.destroyed ? parent.id : NaN;
      return g;
    }
    // An installed app from before this call has only the parts.
    const r = getRect(id);
    const o = getOffsetMetrics(id);
    const size = getScrollSize(id);
    const s = getScrollOffset(id, size);
    return [
      r.x,
      r.y,
      r.width,
      r.height,
      o.left,
      o.top,
      o.width,
      o.height,
      o.clientLeft,
      o.clientTop,
      o.clientWidth,
      o.clientHeight,
      s.x,
      s.y,
      size.width,
      size.height,
      o.parentId,
    ];
  }

  return { getRect, measureInWindow, getOffsetMetrics, getScrollSize, getScrollOffset, readElementGeometry };
}
