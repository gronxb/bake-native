// Direct host writes wait for the renderer's reset, while imperative writes request a microtask.
// A synchronous commit consumes both so the queued task does not commit a second time.
export function createCommitScheduler(bn, schedulePostBatchFlush, later) {
  let inBatch = false;
  let pending = false;
  let dirty = false;
  let commits = 0; // Running now. An event of one can start another.
  let dispatching = 0;

  function flush() {
    pending = false;
    dirty = false;
    if (typeof bn.commit !== 'function') return;
    return bn.commit()?.focusKey;
  }

  /** A commit without a batch. `applyBatch` has its own pair around the writes and the commit. */
  function flushAlone() {
    later.enter();
    commits++;
    try {
      return flush();
    } finally {
      commits--;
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
    /**
     * `dispatch`, and after a throw the commit that waits. A caller that lets the error through to C++ gets no
     * microtask then (`__bnDispatch` catches it, so there they run). So the commit would wait for the next event.
     * The outermost event commits, and none that comes in a running commit.
     */
    commitAfterThrow(dispatch) {
      return (root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi) => {
        dispatching++;
        try {
          return dispatch(root, elementFn, closeRequestFn, key, type, payload, extra, mediaApi);
        } catch (error) {
          try {
            if (dispatching === 1 && commits === 0) flushPending();
          } catch (other) {
            console.error(other);
          }
          throw error;
        } finally {
          dispatching--;
        }
      };
    },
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
      commits++;
      try {
        if (writeBatch(batch)) focusKey = flush();
      } finally {
        inBatch = false;
        commits--;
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
