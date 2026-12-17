// Host timer & queueMicrotask validation wrapper.
// Signal Engine installs native setTimeout/setInterval/clearTimeout/clearInterval/rAF in bake_jsi;
// we wrap native timers (or install fallback post('timer') timers when running without __bn) so
// both paths enforce Web/HTML validation: TypeError on non-function callbacks, BigInt delay
// rejection, 32-bit overflow clamping (> 0x7fffffff -> 0), exact integer ID matching on clear*
// (so `clearTimeout(id + 0.5)` is a no-op), and WebIDL `.length` values.

function normalizeTimerDelay(ms) {
  if (ms === undefined) return 0;
  // Unary plus invokes ECMAScript ToNumber (rejects BigInt and Symbol with TypeError).
  const n = +ms;
  if (!Number.isFinite(n) || n <= 0 || n > 0x7fffffff) return 0;
  return Math.trunc(n);
}

function parseCancelTimerId(id) {
  if (id === undefined || id === null) return null;
  let n;
  if (typeof id === 'number') {
    n = id;
  } else if (typeof id === 'string') {
    if (id.trim() === '') return null;
    n = Number(id);
  } else if (typeof id === 'object') {
    try {
      n = +id;
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if (!Number.isInteger(n) || n <= 0 || n > 0xffffffff) return null;
  return n;
}

export function installHostTimers(g, { postFn = () => {}, useNative = false } = {}) {
  const hasNative =
    useNative &&
    typeof g.setTimeout === 'function' &&
    typeof g.setInterval === 'function' &&
    typeof g.clearTimeout === 'function' &&
    typeof g.clearInterval === 'function';

  if (hasNative) {
    const rawSetTimeout = g.setTimeout;
    const rawSetInterval = g.setInterval;
    const rawClearTimeout = g.clearTimeout;
    const rawClearInterval = g.clearInterval;

    g.setTimeout = function setTimeout(fn, ms = 0, ...args) {
      if (typeof fn !== 'function') {
        throw new TypeError("Failed to execute 'setTimeout': parameter 1 is not of type 'Function'.");
      }
      const delay = normalizeTimerDelay(ms);
      return rawSetTimeout(fn, delay, ...args);
    };
    g.setInterval = function setInterval(fn, ms = 0, ...args) {
      if (typeof fn !== 'function') {
        throw new TypeError("Failed to execute 'setInterval': parameter 1 is not of type 'Function'.");
      }
      const delay = normalizeTimerDelay(ms);
      return rawSetInterval(fn, delay, ...args);
    };
    g.clearTimeout = function clearTimeout(id = undefined) {
      const parsed = parseCancelTimerId(id);
      if (parsed === null) return;
      rawClearTimeout(parsed);
    };
    g.clearInterval = function clearInterval(id = undefined) {
      const parsed = parseCancelTimerId(id);
      if (parsed === null) return;
      rawClearInterval(parsed);
    };
  } else {
    let nextTimer = 1;
    const timers = new Map();
    const schedule = (fn, ms, args, repeat, name) => {
      if (typeof fn !== 'function') {
        throw new TypeError(`Failed to execute '${name}': parameter 1 is not of type 'Function'.`);
      }
      const delay = normalizeTimerDelay(ms);
      const id = nextTimer++;
      timers.set(id, { fn, args, ms: delay, repeat, frame: false });
      postFn('timer', JSON.stringify({ id, ms: delay, frame: false }));
      return id;
    };
    const cancel = (id) => {
      const parsed = parseCancelTimerId(id);
      if (parsed === null) return;
      timers.delete(parsed);
    };
    g.setTimeout = function setTimeout(fn, ms = 0, ...args) {
      return schedule(fn, ms, args, false, 'setTimeout');
    };
    g.setInterval = function setInterval(fn, ms = 0, ...args) {
      return schedule(fn, ms, args, true, 'setInterval');
    };
    g.clearTimeout = function clearTimeout(id = undefined) {
      cancel(id);
    };
    g.clearInterval = function clearInterval(id = undefined) {
      cancel(id);
    };
    g.__bakeTimer = (id, time) => {
      const t = timers.get(id);
      if (!t) return;
      if (t.repeat) postFn('timer', JSON.stringify({ id, ms: t.ms }));
      else timers.delete(id);
      if (t.frame) t.fn(time);
      else t.fn(...t.args);
    };
  }

  if (typeof g.cancelAnimationFrame === 'function') {
    const rawCancelRAF = g.cancelAnimationFrame;
    g.cancelAnimationFrame = function cancelAnimationFrame(id) {
      const parsed = parseCancelTimerId(id);
      if (parsed === null) return;
      rawCancelRAF(parsed);
    };
  }

  const rawQueueMicrotask = typeof g.queueMicrotask === 'function' ? g.queueMicrotask : null;
  g.queueMicrotask = function queueMicrotask(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError("Failed to execute 'queueMicrotask': parameter 1 is not of type 'Function'.");
    }
    if (rawQueueMicrotask) {
      rawQueueMicrotask(fn);
      return;
    }
    Promise.resolve().then(() => {
      fn();
    });
  };
}
