// Native runtime globals that Node.js lacks, provided for virtual component tests so components
// run as they do on device. Everything else on the documented native global list that apps
// commonly reach (timers, queueMicrotask, performance.now, fetch, URL, crypto, ...) is already in Node.

const FRAME_MS = 16;

/**
 * A requestAnimationFrame queue in the shape of the native host's: numeric ids from 1, every
 * callback requested before a frame runs in that frame with one `performance.now()` timestamp, and a
 * callback requested inside a frame waits for the next one. `clock` is read at call time, so fake
 * timers installed after this is created still drive the frames.
 */
export function createAnimationFrames(clock = globalThis) {
  const callbacks = new Map();
  let nextId = 1;
  let timer = null;

  function stopTimer() {
    if (timer === null) return;
    clock.clearTimeout(timer);
    timer = null;
  }

  function runFrame() {
    timer = null;
    const firstOfNextFrame = nextId;
    const time = clock.performance.now();
    // Map iteration follows insertion (= id) order and sees deletions made by earlier callbacks.
    for (const [id, callback] of callbacks) {
      if (id >= firstOfNextFrame) break;
      callbacks.delete(id);
      try {
        callback(time);
      } catch (error) {
        clock.queueMicrotask(() => {
          throw error;
        });
      }
    }
    if (callbacks.size > 0) schedule();
  }

  function schedule() {
    timer = clock.setTimeout(runFrame, FRAME_MS);
    // A pending frame (a library's retry loop) must not keep a node:test or Bun run alive.
    timer?.unref?.();
  }

  return {
    request(callback) {
      if (typeof callback !== 'function') return 0;
      const id = nextId++;
      callbacks.set(id, callback);
      if (timer === null) schedule();
      return id;
    },
    cancel(id) {
      callbacks.delete(id);
      if (callbacks.size === 0) stopTimer();
    },
    reset() {
      callbacks.clear();
      stopTimer();
    },
  };
}

/**
 * Install the native globals missing from `target`. Globals the environment already has (jsdom, a
 * user stub, fake timers) are left alone. Returns the installed frame queue, or `null` if none.
 */
export function installNativeTestGlobals(target = globalThis) {
  if (typeof target.requestAnimationFrame === 'function') return null;
  const frames = createAnimationFrames(target);
  target.requestAnimationFrame = (callback) => frames.request(callback);
  target.cancelAnimationFrame = (id) => frames.cancel(id);
  return frames;
}
