// Async helpers (`waitFor`, `flushMicrotasks`) for BakeNative component tests.

/** Flush pending microtasks so async state updates and effects settle. */
export async function flushMicrotasks(turns = 2) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

/**
 * Retry `callback` until it succeeds without throwing, or throw the latest error once `timeout` elapses.
 * Runner-agnostic: works identically in Vitest, Jest, Node's `node:test`, and Bun.
 */
export async function waitFor(callback, options = {}) {
  const timeout = options.timeout ?? 1000;
  const interval = options.interval ?? 10;
  const deadline = Date.now() + timeout;
  let lastError;

  while (true) {
    try {
      const value = await callback();
      return value;
    } catch (err) {
      lastError = err;
      if (Date.now() >= deadline) {
        throw lastError;
      }
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
  }
}
