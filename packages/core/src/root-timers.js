// A callback already copied into a native delivery queue can outlive cancellation.
export function trackRootTimers(host, current, run) {
  const pending = new Map();
  const frames = new Map();
  for (const [set, clear, repeat] of [
    ['setTimeout', 'clearTimeout', false],
    ['setInterval', 'clearInterval', true],
    ['requestAnimationFrame', 'cancelAnimationFrame', false],
  ]) {
    const schedule = host[set];
    const cancel = host[clear];
    if (!schedule || !cancel) continue;
    const entries = set === 'requestAnimationFrame' ? frames : pending;
    host[set] = function (callback, ...args) {
      const owner = current();
      if (!owner || typeof callback !== 'function') return schedule(callback, ...args);
      const entry = { owner, cancel };
      const id = schedule(
        (...values) => {
          if (entries.get(id) !== entry) return;
          if (!repeat) entries.delete(id);
          if (owner.live) return run(owner, () => callback(...values));
        },
        ...args,
      );
      entries.set(id, entry);
      return id;
    };
    host[clear] = function (id = undefined) {
      entries.delete(id);
      cancel(id);
    };
  }
  function cancel(owner) {
    for (const entries of [pending, frames]) {
      for (const [id, entry] of entries)
        if (entry.owner === owner) {
          entries.delete(id);
          entry.cancel(id);
        }
    }
  }
  return cancel;
}
