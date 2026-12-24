const throwLater = (error) =>
  queueMicrotask(() => {
    throw error;
  });

/**
 * Ends the roots of one runtime before the host frees it. Each effect cleanup of the app runs before `end` returns.
 * `report` shows an error on the page, where the build has that. `bn` is the native document.
 */
export function createRootEnd(report, bn) {
  const roots = [];
  let ended = false;
  return {
    /** For the errors of the roots. Once the end has begun nobody sees the page, so they go to the console. */
    report: report && ((error) => (ended ? throwLater : report)(error)),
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
          throwLater(error);
        }
      }
    },
  };
}
