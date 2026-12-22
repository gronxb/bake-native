// Hydration child-pointer linking, layout listener flushing, and microtask commit coalescing.

export function linkHydrationChildren(state, bn, nodes, parentHandle) {
  if (!nodes || nodes.length === 0) return null;
  let first = null;
  let prevMeta = null;
  for (let i = 0; i < nodes.length; i++) {
    const item = nodes[i];
    const meta = state.getMeta(item.h);
    meta.kind = item.kind;
    meta.customType = item.customType || 0;
    meta.bakedText = typeof item.text === 'string' ? item.text : '';
    state.ensureKey(bn, item.h, meta);
    if (parentHandle) state.parentOf.set(item.h, parentHandle);
    meta.firstChild = linkHydrationChildren(state, bn, item.children, item.h);
    meta.nextSibling = null;
    if (first === null) first = item.h;
    if (prevMeta !== null) prevMeta.nextSibling = item.h;
    prevMeta = meta;
  }
  return first;
}

export function collectChangedLayouts(state, bn) {
  const pending = [];
  const hasLocalRect = typeof bn.localRect === 'function';
  const readLocal = hasLocalRect ? bn.localRect : typeof bn.rect === 'function' ? bn.rect : null;
  const hasLayoutFrame = typeof bn.layoutFrame === 'function';
  if (!readLocal && !hasLayoutFrame) return pending;
  let originX = 0;
  let originY = 0;
  let originRead = false;
  for (const handle of [...state.layoutEntries]) {
    const meta = state.metaByHandle.get(handle);
    const hasLayout = meta && typeof meta.onLayout === 'function';
    const hasParentLayout = meta && typeof meta.onParentLayout === 'function';
    if (!hasLayout && !hasParentLayout) {
      state.layoutEntries.delete(handle);
      continue;
    }
    let x = 0;
    let y = 0;
    let width = 0;
    let height = 0;
    if (hasLayout || !hasLayoutFrame) {
      if (!readLocal) continue;
      const r = readLocal(handle);
      if (!r) continue;
      x = Number(r.x) || 0;
      y = Number(r.y) || 0;
      width = Number(r.width) || 0;
      height = Number(r.height) || 0;
    }
    if (hasLayout && (width > 0 || height > 0)) {
      const prev = meta.lastLayout;
      if (!prev || prev.x !== x || prev.y !== y || prev.width !== width || prev.height !== height) {
        meta.lastLayout = { x, y, width, height };
        const inModal = hasLocalRect && typeof bn.isInModal === 'function' && Boolean(bn.isInModal(handle));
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
        const layout = { x: wx, y: wy, width, height };
        pending.push({
          fn: meta.onLayout,
          ev: { x: wx, y: wy, width, height, rootTop: wy - y, nativeEvent: { layout } },
        });
      }
    }
    if (hasParentLayout) {
      const frame = hasLayoutFrame ? bn.layoutFrame(handle) : null;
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
        const parentHandle = state.parentOf.get(handle);
        const pr = parentHandle && readLocal ? readLocal(parentHandle) : null;
        relX = pr ? x - (Number(pr.x) || 0) : x;
        relY = pr ? y - (Number(pr.y) || 0) : y;
        relW = width;
        relH = height;
      }
      if (relW > 0 || relH > 0) {
        const prevParent = meta.lastParentLayout;
        if (
          !prevParent ||
          prevParent.x !== relX ||
          prevParent.y !== relY ||
          prevParent.width !== relW ||
          prevParent.height !== relH
        ) {
          const layout = { x: relX, y: relY, width: relW, height: relH };
          meta.lastParentLayout = layout;
          pending.push({
            fn: meta.onParentLayout,
            ev: { x: relX, y: relY, width: relW, height: relH, nativeEvent: { layout } },
          });
        }
      }
    }
  }
  return pending;
}

export function createLayoutAndCommitScheduler({
  state,
  getBn,
  getPriority,
  setPriority,
  defaultEventPriority,
  flushSyncWork,
}) {
  let pendingHydrationCommit = false;
  let hydrationCommitScheduled = false;

  function flushLayoutListeners(syncFlush = false) {
    if (state.layoutEntries.size === 0) return;
    const bn = getBn();
    if (typeof bn.rect !== 'function') return;
    const pending = collectChangedLayouts(state, bn);
    if (pending.length === 0) return;
    const run = () => {
      for (let i = 0; i < pending.length; i++) {
        try {
          pending[i].fn(pending[i].ev);
        } catch {}
      }
    };
    if (syncFlush) {
      const prevPriority = getPriority();
      try {
        setPriority(defaultEventPriority);
        flushSyncWork(run);
      } finally {
        setPriority(prevPriority);
      }
    } else {
      run();
    }
  }

  function scheduleHydrationCommit(bn) {
    pendingHydrationCommit = true;
    if (!hydrationCommitScheduled) {
      hydrationCommitScheduled = true;
      queueMicrotask(() => {
        hydrationCommitScheduled = false;
        if (pendingHydrationCommit) {
          pendingHydrationCommit = false;
          bn.commit();
          flushLayoutListeners(false);
        }
      });
    }
  }

  return {
    flushLayoutListeners,
    scheduleHydrationCommit,
  };
}
