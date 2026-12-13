// The host can keep a dismissed page alive during its exit animation. Focus follows
// the router's history, independently of which native views are still mounted.
export function createStateStore(read, activeTab = () => null) {
  const listeners = new Set();
  let previous, snapshot;

  function getState() {
    const screens = read();
    if (screens !== previous) {
      const routes = Object.freeze(screens.map((screen) => screen.route));
      const index = routes.length - 1;
      snapshot = Object.freeze({ activeTab: activeTab(), routes, index, current: routes[index], canGoBack: index > 0 });
      previous = screens;
    }
    return snapshot;
  }

  return {
    subscribe(listener) {
      const subscription = { listener };
      listeners.add(subscription);
      return () => listeners.delete(subscription);
    },
    notify() {
      // A synchronous render can dispose or mount subscriptions. A newly mounted
      // hook already read this snapshot, so it should only hear the next change.
      for (const subscription of [...listeners]) {
        if (listeners.has(subscription)) subscription.listener();
      }
    },
    select(selector) {
      if (!selector) return getState;
      // Repeated external-store reads must return the same reference, even for
      // selectors that allocate. Keep the cache local to this hook's selector.
      let last, result;
      return () => {
        const state = getState();
        if (state !== last) {
          result = selector(state);
          last = state;
        }
        return result;
      };
    },
  };
}
