// The component of a route, from its loader.

export function isComponentLike(v) {
  if (typeof v === 'function') return true;
  if (v && typeof v === 'object' && typeof v.$$typeof === 'symbol') return true;
  return false;
}

/** What a load that failed says. An app can throw anything, also a value that has no text. */
export function reasonText(cause) {
  try {
    return String(cause?.message ?? cause);
  } catch {
    return 'an error without a text';
  }
}

/**
 * The component of a route entry when it is there: given, loaded before, or by a loader that answers at once
 * (a native chunk). Otherwise the promise of it, which the caller keeps. After a load that failed, a call asks again.
 */
export function resolveRouteComponent(entry) {
  if (!entry) return null;
  if (entry.component) return entry.component;
  const loader = entry.__bnLoad || entry.lazy;
  if (typeof loader !== 'function') return null;
  const failed = (cause) => {
    entry.failure = { cause };
    throw cause;
  };
  let loaded;
  try {
    loaded = loader();
  } catch (cause) {
    failed(cause);
  }
  if (typeof loaded?.then === 'function')
    return Promise.resolve(loaded).then((module) => componentOf(entry, module), failed);
  return (entry.component = componentOf(entry, loaded));
}

function componentOf(entry, loaded) {
  if (isComponentLike(loaded)) return loaded;
  if (loaded && typeof loaded === 'object') {
    const named = [loaded[entry.__bnExport], loaded.default, loaded.App, ...Object.values(loaded)];
    const found = named.find(isComponentLike);
    if (found) return found;
  }
  // On Hermes a file that threw is not evaluated again, and gives what it had exported until then.
  const { failure } = entry;
  const before = failure ? `. An earlier load failed: ${reasonText(failure.cause)}` : '';
  throw new Error(`route(${JSON.stringify(entry.path)}): lazy route chunk did not export a component${before}`);
}
