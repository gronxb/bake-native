// A lifetime is a generation token. A retained token never becomes live again,
// even when the host mounts a new document in the same view.
const statuses = new Map([
  ['visible', 'active'],
  ['active', 'active'],
  ['hidden', 'background'],
  ['background', 'background'],
  ['inactive', 'inactive'],
]);

function createLifetime(initial, report, release) {
  const listeners = new Map();
  let current = initial;
  let live = true;
  return {
    get live() {
      return live;
    },
    get listenerCount() {
      return listeners.size;
    },
    appState: {
      get currentState() {
        return current;
      },
      addEventListener(type, handler) {
        if (!live || type !== 'change' || typeof handler !== 'function') return { remove() {} };
        const subscription = {
          remove() {
            if (listeners.get(handler) === subscription) listeners.delete(handler);
          },
        };
        if (!listeners.has(handler)) listeners.set(handler, subscription);
        return listeners.get(handler);
      },
    },
    dispatch(event) {
      const next = statuses.get(event);
      if (!live || !next || next === current) return;
      current = next;
      for (const [handler, subscription] of [...listeners]) {
        if (listeners.get(handler) !== subscription) continue;
        try {
          handler(next);
        } catch (error) {
          report(error);
        }
      }
    },
    dispose() {
      if (!live) return;
      live = false;
      listeners.clear();
      release();
    },
  };
}

// A standalone document already exists during module evaluation. The first
// renderer claims it, preserving any subscriptions made before mount.
export function createRootRegistry(hasAppRoot, initial, report, connect) {
  const mounted = new Set();
  const create = (subscribe) => {
    const root = createLifetime(initial, report, () => {
      mounted.delete(root);
      disconnect?.();
    });
    const disconnect = subscribe?.(root.dispatch);
    return root;
  };
  let document = create(connect);
  function primary() {
    if (!document.live) document = create(connect);
    return document;
  }
  function globalState() {
    if (!hasAppRoot() || mounted.size > 1 || (mounted.size && !mounted.has(document))) {
      const error = new Error(
        'E_ROOT_CONTEXT: AppState requires a single app root. Call useAppState() in embedded screens. For a standalone app, set rootView.isAppRoot = true before loading the bundle.',
      );
      error.code = 'E_ROOT_CONTEXT';
      throw error;
    }
    return primary().appState;
  }
  return {
    get document() {
      return primary();
    },
    mount() {
      const root = mounted.size ? create() : primary();
      mounted.add(root);
      return root;
    },
    global: {
      get currentState() {
        return globalState().currentState;
      },
      addEventListener(type, handler) {
        return globalState().addEventListener(type, handler);
      },
    },
  };
}
