import { createRootRegistry } from './root-lifetime.js';

// One native document per Hermes realm. A browser owns the page's default
// root. Additional renderer roots use their own lifetime and event source.
export function createAppStateBinding(env, report, getHost) {
  const page = env.document;
  const roots = createRootRegistry(
    () => env.__bakeHasAppRoot !== false,
    page?.visibilityState === 'hidden' ? 'background' : 'active',
    report,
    connect,
    getHost,
  );
  function connect(dispatch) {
    const events = (env.__bakeHostListeners ??= new Map());
    const subscriptions = ['__bakeVisibility', '__bakeAppState'].map((name) => {
      let handlers = events.get(name);
      if (!handlers) events.set(name, (handlers = new Set()));
      handlers.add(dispatch);
      return handlers;
    });
    const changed = () => dispatch(page.visibilityState);
    page?.addEventListener('visibilitychange', changed);
    return () => {
      for (const handlers of subscriptions) handlers.delete(dispatch);
      page?.removeEventListener('visibilitychange', changed);
    };
  }
  if (page) roots.mount();
  return {
    documentRoot: () => roots.document,
    mountRootLifetime: roots.mount,
    AppState: roots.global,
    Alert: roots.Alert,
  };
}
