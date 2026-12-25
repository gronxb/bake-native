import type { Store } from '../src/state/store.ts';

/** Follows a store until its value is accepted; fails after 15 seconds with the last value. */
export function until<A>(store: Store<A>, accept: (value: A) => boolean) {
  return new Promise<A>((resolve, reject) => {
    const check = () => {
      if (!accept(store.get())) return;
      clearTimeout(timer);
      stop();
      resolve(store.get());
    };
    const timer = setTimeout(
      () => reject(new Error(`last seen: ${JSON.stringify(store.get())?.slice(0, 2000)}`)),
      15_000,
    );
    const stop = store.subscribe(check);
    check();
  });
}
