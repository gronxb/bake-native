// What the first mount of an app waits for. A native host has the baked first screen on the display then, so the
// app is mounted once, with its content, and not before with a hole in it.

let handedOver;
// The last root. Another one takes its place, also while it waits.
let latest;

/**
 * Hands over what the first mount waits for. `load()` gives nothing when all is there. Otherwise it gives
 * `{ what, ready }`: a promise and its name for messages. When the promise is there, `load()` is asked again.
 * `end()`, if given, is called when nobody waits any more before that. The last one handed over counts.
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

  function endWait() {
    const ended = wait;
    wait = undefined;
    ended?.end?.();
  }

  function start() {
    if (state !== 'waiting') return;
    // Taken out: another root does not wait for it.
    load = handedOver ?? load;
    handedOver = undefined;
    // The last start owns the mount. An older one mounts and reports nothing.
    const own = ++turn;
    endWait();
    const next = load?.();
    // `load` calls code of the app, which can start this root again or end it.
    if (own !== turn) {
      if (next && next !== wait) {
        next.end?.();
        // Nobody waits for it, so its error is nobody's.
        next.ready.catch(() => {});
      }
      return;
    }
    wait = next;
    if (report) report.waitsFor = next?.what;
    if (!next) {
      state = 'mounted';
      return mount();
    }
    // Nobody has to have an `end`, so a wait that is over can still settle.
    const settled = (go) => (value) => {
      if (own !== turn) return;
      wait = undefined;
      go(value);
    };
    const done = next.ready.then(
      settled(start),
      settled((error) => {
        throw error;
      }),
    );
    if (report) done.catch((error) => (report.error = error));
  }

  const root = {
    start,
    get mounted() {
      return state === 'mounted';
    },
    /** Ends the wait. True when there was one, so nothing is ever mounted. */
    cancel() {
      if (state !== 'waiting') return false;
      turn++;
      state = 'cancelled';
      endWait();
      return true;
    },
  };
  latest?.cancel();
  return (latest = root);
}
