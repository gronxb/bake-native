// The one global hook a host calls when its viewport changes, shared by every session of a runtime.

// Sessions sharing a runtime can detach in any order. Keep other renderers' hooks intact.
const viewportHooks = new WeakMap();

function installViewportHook(previous) {
  const listeners = new Set();
  const hook = (...args) => {
    if (typeof previous === 'function') {
      try {
        previous(...args);
      } catch {}
    }
    let failure;
    for (const flush of listeners) {
      try {
        flush();
      } catch (error) {
        failure = error;
      }
    }
    if (failure) throw failure;
  };
  const group = { previous, listeners, hook };
  viewportHooks.set(hook, group);
  globalThis.__bnOnViewportChange = hook;
  return group;
}

export function watchViewportChange(listener) {
  const current = typeof globalThis.__bnOnViewportChange === 'function' ? globalThis.__bnOnViewportChange : undefined;
  const { previous, listeners, hook } = viewportHooks.get(current) ?? installViewportHook(current);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && globalThis.__bnOnViewportChange === hook) globalThis.__bnOnViewportChange = previous;
  };
}
