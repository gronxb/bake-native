// W3C Cooperative Scheduling of Background Tasks (requestIdleCallback / cancelIdleCallback)
// for native targets (Hermes has no native idle scheduler).

const MAX_IDLE_BUDGET_MS = 50;
const MAX_TIMEOUT_MS = 0x7fffffff;
const INTERNAL = Symbol('bake.idle.internal');
const DEADLINE_STATE = new WeakMap();

function getDeadlineState(self) {
  const st = DEADLINE_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
}

class IdleDeadline {
  constructor(token, didTimeout, getRemaining) {
    if (token !== INTERNAL) {
      throw new TypeError('Illegal constructor');
    }
    DEADLINE_STATE.set(this, {
      didTimeout: Boolean(didTimeout),
      getRemaining,
    });
  }

  get didTimeout() {
    return getDeadlineState(this).didTimeout;
  }

  timeRemaining() {
    const st = getDeadlineState(this);
    if (st.didTimeout) return 0;
    const rem = Number(st.getRemaining());
    if (!Number.isFinite(rem) || rem <= 0) return 0;
    return rem > MAX_IDLE_BUDGET_MS ? MAX_IDLE_BUDGET_MS : rem;
  }
}

for (const key of ['didTimeout', 'timeRemaining']) {
  const desc = Object.getOwnPropertyDescriptor(IdleDeadline.prototype, key);
  if (desc) {
    Object.defineProperty(IdleDeadline.prototype, key, { ...desc, enumerable: true });
  }
}
Object.defineProperty(IdleDeadline.prototype, Symbol.toStringTag, {
  value: 'IdleDeadline',
  writable: false,
  enumerable: false,
  configurable: true,
});

export function createIdleScheduler(opts = {}) {
  const scheduleTimeout =
    typeof opts.setTimeout === 'function' ? opts.setTimeout : (fn, ms) => globalThis.setTimeout(fn, ms);
  const cancelTimer = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : (id) => globalThis.clearTimeout(id);
  const now =
    typeof opts.now === 'function'
      ? opts.now
      : () => (typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now());
  const idleDelayMs = typeof opts.idleDelayMs === 'number' && opts.idleDelayMs >= 0 ? opts.idleDelayMs : 1;
  const rawBudget =
    typeof opts.idleBudgetMs === 'number' && opts.idleBudgetMs >= 0 ? opts.idleBudgetMs : MAX_IDLE_BUDGET_MS;
  const idleBudgetMs = Math.min(MAX_IDLE_BUDGET_MS, rawBudget);

  let nextHandle = 1;
  const pending = new Map();

  function clearEntryTimers(entry) {
    if (entry.idleTimer !== null) {
      cancelTimer(entry.idleTimer);
      entry.idleTimer = null;
    }
    if (entry.timeoutTimer !== null) {
      cancelTimer(entry.timeoutTimer);
      entry.timeoutTimer = null;
    }
  }

  function invokeEntry(handle, triggeredByTimeout) {
    const entry = pending.get(handle);
    if (!entry || entry.cancelled) return;
    pending.delete(handle);
    clearEntryTimers(entry);

    const startedAt = now();
    const didTimeout = triggeredByTimeout || (entry.deadlineAt !== null && startedAt >= entry.deadlineAt);
    const budgetEnd = startedAt + idleBudgetMs;

    const deadline = new IdleDeadline(INTERNAL, didTimeout, () => budgetEnd - now());
    entry.callback(deadline);
  }

  function requestIdleCallback(callback, options = undefined) {
    if (arguments.length < 1 || typeof callback !== 'function') {
      throw new TypeError("Failed to execute 'requestIdleCallback': parameter 1 is not of type 'Function'.");
    }
    if (options !== undefined && options !== null && typeof options !== 'object' && typeof options !== 'function') {
      throw new TypeError("Failed to execute 'requestIdleCallback': parameter 2 is not of type 'IdleRequestOptions'.");
    }

    let timeoutMs = null;
    if (options != null && options.timeout !== undefined) {
      // Unary + invokes WebIDL ToNumber (rejects BigInt and Symbol with TypeError).
      const parsed = +options.timeout;
      if (Number.isFinite(parsed)) {
        if (parsed <= 0) {
          timeoutMs = 0;
        } else if (parsed > MAX_TIMEOUT_MS) {
          timeoutMs = MAX_TIMEOUT_MS;
        } else {
          timeoutMs = Math.trunc(parsed);
        }
      } else if (parsed === Infinity) {
        timeoutMs = MAX_TIMEOUT_MS;
      } else if (parsed === -Infinity) {
        timeoutMs = 0;
      }
    }

    const handle = nextHandle++;
    const scheduledAt = now();
    const deadlineAt = timeoutMs !== null ? scheduledAt + timeoutMs : null;

    const entry = {
      callback,
      cancelled: false,
      deadlineAt,
      idleTimer: null,
      timeoutTimer: null,
    };
    pending.set(handle, entry);

    if (timeoutMs !== null && timeoutMs <= idleDelayMs) {
      entry.timeoutTimer = scheduleTimeout(() => invokeEntry(handle, true), timeoutMs);
    } else {
      entry.idleTimer = scheduleTimeout(() => invokeEntry(handle, false), idleDelayMs);
      if (timeoutMs !== null) {
        entry.timeoutTimer = scheduleTimeout(() => invokeEntry(handle, true), timeoutMs);
      }
    }

    return handle;
  }

  function cancelIdleCallback(handle) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'cancelIdleCallback': 1 argument required, but only 0 present.");
    }
    const id = +handle;
    if (!Number.isInteger(id)) return;
    const entry = pending.get(id);
    if (!entry) return;
    entry.cancelled = true;
    pending.delete(id);
    clearEntryTimers(entry);
  }

  return { requestIdleCallback, cancelIdleCallback };
}

export function installIdleCallback(g, { force = false } = {}) {
  if (!force && typeof g.requestIdleCallback === 'function' && typeof g.cancelIdleCallback === 'function') {
    return {
      requestIdleCallback: g.requestIdleCallback,
      cancelIdleCallback: g.cancelIdleCallback,
    };
  }

  // Look up timers dynamically at call time so fake timers (e.g. vi.useFakeTimers) work cleanly.
  const scheduler = createIdleScheduler({
    setTimeout: (fn, ms) => (typeof g.setTimeout === 'function' ? g.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms)),
    clearTimeout: (id) => (typeof g.clearTimeout === 'function' ? g.clearTimeout(id) : globalThis.clearTimeout(id)),
    now: () => (typeof g.performance?.now === 'function' ? g.performance.now() : Date.now()),
  });

  Object.defineProperty(g, 'requestIdleCallback', {
    value: scheduler.requestIdleCallback,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  Object.defineProperty(g, 'cancelIdleCallback', {
    value: scheduler.cancelIdleCallback,
    writable: true,
    configurable: true,
    enumerable: false,
  });

  return scheduler;
}
