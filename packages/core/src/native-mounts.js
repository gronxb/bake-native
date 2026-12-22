import { trackRootTimers } from './root-timers.js';

// A native document normally has one root. Concurrent mounts share the host,
// but have separate node stores, subscriptions and scheduled callbacks.
export function createNativeMounts(host) {
  const live = new Set();
  let current;
  let active;
  const owner = () => active ?? current;
  function run(mount, callback) {
    const previous = active;
    active = mount;
    try {
      return callback();
    } finally {
      active = previous;
    }
  }
  const cancelTimers = trackRootTimers(host, owner, run);
  const hostEvent = host.__bakeHostEvent;
  const hostTimer = host.__bakeTimer;

  host.__bakeSubscribe = (set, handler) => {
    const mount = owner();
    if (!mount) {
      set.add(handler);
      return () => set.delete(handler);
    }
    const listener = (payload) => {
      if (mount.live) return run(mount, () => handler(payload));
    };
    set.add(listener);
    const unsubscribe = () => {
      mount.subscriptions.delete(unsubscribe);
      return set.delete(listener);
    };
    mount.subscriptions.add(unsubscribe);
    return unsubscribe;
  };

  function add(mount, release) {
    function unmount() {
      if (!mount.live) return;
      mount.live = false;
      try {
        run(mount, () => mount.root.dispose());
      } finally {
        live.delete(mount);
        for (const off of mount.subscriptions) off();
        cancelTimers(mount);
        release();
        if (current === mount) {
          current = undefined;
          for (const remaining of live) current = remaining;
          if (current) current.activate();
          else {
            host.__bakeRoot = null;
            host.__bakeHostEvent = hostEvent;
            host.__bakeTimer = hostTimer;
            host.__bnDispatch = () => 0;
            host.__bakeDispatch = host.__bakeDispatchEvent = () => false;
          }
        }
      }
    }
    mount.handle = { unmount };
    mount.live = true;
    mount.subscriptions = new Set();
    live.add(mount);
    current = mount;
    mount.activate();
  }

  function unmountAll() {
    let failure;
    for (const mount of [...live]) {
      try {
        mount.handle.unmount();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }
  return {
    live,
    get current() {
      return current;
    },
    add,
    run,
    unmountAll,
  };
}
