// What the first mount of an app waits for. A native host has the baked first screen on the display then, so the
// app is mounted once, with its content, and not before with a hole in it.

let handedOver;

/**
 * Hands over what the first mount waits for. `load()` is asked at the mount and gives `{ what, ready }`: a promise and
 * its name for messages, and `end()` when nobody waits for it any more. It gives nothing when all is there. The last
 * one handed over counts.
 */
export function beforeFirstMount(load) {
  handedOver = load;
}

/**
 * Runs `mount` in the call of `start`, or when all that was handed over is ready. A promise that fails is an uncaught
 * error and nothing is mounted. A build gives `__bakeFirstMount`, which gets what went on after the bundle ran.
 */
export function createFirstMount(mount) {
  const report = globalThis.__bakeFirstMount;
  let load;
  let turn = 0;
  let wait;
  let state = 'waiting';

  function start() {
    if (state === 'cancelled') return;
    // Taken out: another root does not wait for it.
    load = handedOver ?? load;
    handedOver = undefined;
    // The last start owns the mount. An older one mounts and reports nothing.
    const own = ++turn;
    wait?.end?.();
    wait = load?.();
    if (report) report.waitsFor = wait?.what;
    if (!wait) {
      state = 'mounted';
      return mount();
    }
    const done = wait.ready.then(
      () => own === turn && start(),
      (error) => {
        if (own === turn) throw error;
      },
    );
    if (report) done.catch((error) => (report.error = error));
  }

  return {
    start,
    get mounted() {
      return state === 'mounted';
    },
    /** Ends the wait. True when there was one, so nothing is ever mounted. */
    cancel() {
      if (state !== 'waiting') return false;
      turn++;
      wait?.end?.();
      state = 'cancelled';
      return true;
    },
  };
}
