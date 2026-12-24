/**
 * Opens Octane's event scopes for core.
 *
 * Octane renders at once at the end of a `discrete` scope, also while one of its effects is still running. For an
 * event that comes from a call of the app, such as `focus()` in an effect, that runs the effect again without end or
 * throws. `default` renders right after the effect, as Octane's DOM build does. A scope inside an open one keeps the
 * priority of the open one, so a call in a click handler stays part of the click.
 *
 * Every event of the host comes through here, so a scope makes no function of its own: `run` takes the next one from
 * `nextFn`. `openScope` calls it before it returns.
 */
export function createEventScope(openScope) {
  let current = null;
  let nextFn = null;
  let nextPriority = null;
  const run = () => {
    const fn = nextFn;
    const outer = current;
    nextFn = null;
    current = nextPriority;
    try {
      return fn();
    } finally {
      current = outer;
    }
  };
  return (priority, fn, fromCall = false) => {
    nextFn = fn;
    nextPriority = current ?? (fromCall ? 'default' : priority);
    return openScope(nextPriority, run);
  };
}
