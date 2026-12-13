import { useMemo, useSyncExternalStore } from 'react';

export function useIsMobile(breakpoint = 768) {
  const query = useMemo(() => window.matchMedia(`(min-width: ${breakpoint}px)`), [breakpoint]);
  const subscribe = useMemo(
    () => (notify: () => void) => {
      query.addEventListener('change', notify);
      return () => query.removeEventListener('change', notify);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => !query.matches);
}
