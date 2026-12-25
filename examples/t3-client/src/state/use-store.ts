import { useSyncExternalStore } from 'react';
import type { Store } from './store.ts';

export function useStore<A>(store: Store<A>): A {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
