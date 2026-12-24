/** Ends the roots of one runtime before the host frees it. */
export function createRootEnd(_report) {
  const roots = new Set();
  return {
    add(root) {
      roots.add(root);
    },
    end() {
      for (const root of roots) root.dispose();
    },
  };
}
