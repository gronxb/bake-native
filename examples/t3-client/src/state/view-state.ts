// What the person chose to see. It outlives the screens, which change with the window width.
import type { Store } from './store.ts';

interface Value<A> extends Store<A> {
  set(value: A): void;
}

function value<A>(current: A): Value<A> {
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next) {
      if (Object.is(next, current)) return;
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The key of the thread shown beside the list. */
export const selection = value<string | null>(null);
/** The folded sections of the list that are open. */
export const openShelves = value<ReadonlySet<string>>(new Set());
