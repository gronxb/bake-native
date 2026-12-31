// Direct host writes wait for the renderer's reset, while imperative writes request a microtask.
// A synchronous commit consumes both so the queued task does not commit a second time.
export function createCommitScheduler(bn, schedulePostBatchFlush, later) {
  let inBatch = false;
  let pending = false;
  let dirty = false;

  function flush() {
    pending = false;
    dirty = false;
    if (typeof bn.commit !== 'function') return;
    return bn.commit()?.focusKey;
  }

  /** A commit without a batch. `applyBatch` has its own pair around the writes and the commit. */
  function flushAlone() {
    later.enter();
    try {
      return flush();
    } finally {
      later.leave();
    }
  }

  function flushPending() {
    if (pending) flushAlone();
  }

  function commitDirect() {
    schedulePostBatchFlush(flushAlone());
  }

  return {
    markDirty() {
      dirty = true;
    },
    hasPendingChanges() {
      return dirty || pending;
    },
    scheduleDirectCommit() {
      if (inBatch || pending || typeof bn.commit !== 'function') return;
      pending = true;
      queueMicrotask(flushPending);
    },
    commitDirect,
    resetAfterCommit() {
      if (dirty || pending) commitDirect();
    },
    applyBatch(batch, writeBatch) {
      let focusKey;
      inBatch = true;
      later.enter();
      try {
        if (writeBatch(batch)) focusKey = flush();
      } finally {
        inBatch = false;
        later.leave();
      }
      // Layout and modal focus wait until the renderer has activated new event listeners.
      schedulePostBatchFlush(focusKey);
    },
    dispose() {
      pending = false;
      dirty = false;
      later.dispose();
    },
  };
}
