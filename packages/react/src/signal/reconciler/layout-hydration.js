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
  for (const handle of [...state.layoutEntries]) {
    const meta = state.metaByHandle.get(handle);
    if (!meta || typeof meta.onLayout !== 'function') {
      state.layoutEntries.delete(handle);
      continue;
    }
    const r = bn.rect(handle);
    if (!r) continue;
    const x = Number(r.x) || 0;
    const y = Number(r.y) || 0;
    const width = Number(r.width) || 0;
    const height = Number(r.height) || 0;
    if (!(width > 0 || height > 0)) continue;
    const prev = meta.lastLayout;
    if (prev && prev.x === x && prev.y === y && prev.width === width && prev.height === height) {
      continue;
    }
    meta.lastLayout = { x, y, width, height };
    const layout = { x, y, width, height };
    pending.push({
      fn: meta.onLayout,
      ev: { x, y, width, height, nativeEvent: { layout } },
    });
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
