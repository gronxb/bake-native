import { useLayoutEffect, useRef } from 'react';
import { attachWebRefresh } from '@bake-native/core/host';
// package.json: react-dom in a browser build, dom.js elsewhere, as an app without a web target need not install it.
import { flushSync } from '#react-dom';

const web = typeof __BAKE_TARGET__ === 'undefined' ? typeof window !== 'undefined' : __BAKE_TARGET__ === 'web';

/** Pull to refresh of the scroller whose element `box` holds. */
function usePull(box, { refreshing, onRefresh, horizontal }) {
  const pull = useRef(null);
  const wanted = !horizontal && (refreshing !== undefined || Boolean(onRefresh));
  useLayoutEffect(() => {
    if (!wanted) return undefined;
    pull.current = attachWebRefresh(box.current, flushSync);
    return () => {
      pull.current.disconnect();
      pull.current = null;
    };
  }, [wanted, box]);
  useLayoutEffect(() => pull.current?.update({ refreshing, onRefresh }), [wanted, refreshing, onRefresh]);
}

export const useWebRefresh = web ? usePull : () => {};
