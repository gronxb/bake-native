// Direct host writes wait for the renderer's reset, while imperative writes request a microtask.
// A synchronous commit consumes both so the queued task does not commit a second time.
export function createCommitScheduler(bn, schedulePostBatchFlush) {
  let inBatch = false;
  let pending = false;
  let dirty = false;

  function flush() {
    pending = false;
    dirty = false;
    if (typeof bn.commit !== 'function') return;
    bn.commit();
  }

  function flushPending() {
    if (pending) flush();
  }

  function commitDirect() {
    flush();
    schedulePostBatchFlush();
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
      inBatch = true;
      try {
        if (writeBatch(batch)) flush();
      } finally {
        inBatch = false;
      }
      // Layout and modal focus wait until the renderer has activated new event listeners.
      schedulePostBatchFlush();
    },
    dispose() {
      pending = false;
      dirty = false;
    },
  };
}
