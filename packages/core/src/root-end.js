const throwLater = (error) =>
  queueMicrotask(() => {
    throw error;
  });

/**
 * Ends the roots of one runtime before the host frees it. Each effect cleanup of the app runs before `end` returns.
 * `report` gets what a root throws, `bn` is the native document.
 */
export function createRootEnd(report = throwLater, bn) {
  const roots = [];
  let ended = false;
  return {
    add(root) {
      roots.push(root);
    },
    end() {
      // A cleanup can close the screen again.
      if (ended) return;
      ended = true;
      // The screen is gone: what the roots still change needs no layout and no drawing.
      if (bn) bn.commit = () => {};
      for (const root of roots.reverse()) {
        try {
          root.dispose();
        } catch (error) {
          report(error);
        }
      }
    },
  };
}
