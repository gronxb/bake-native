import {
  createContext,
  createElement,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ScreenStack, TabBar } from '@bake-native/react/screens';
import { hasNativeScreens } from '@bake-native/screens';

export { createRouter, group, tab, tabs, route, setScreenGroup } from '@bake-native/router-core';

const RouterContext = createContext(null);
const VisitContext = createContext(null);

export function useRouter() {
  const router = useContext(RouterContext);
  if (router === null) throw new Error('useRouter must be called inside a RouterProvider.');
  return router;
}

export function useRouterState(selector) {
  const router = useRouter();
  const read = useMemo(() => router.select(selector), [router, selector]);
  return useSyncExternalStore(router.subscribe, read, read);
}

export function useIsFocused() {
  const key = useContext(VisitContext);
  return useRouterState((state) => state.current.key === key);
}

export function usePreventDismiss(when, onPrevented) {
  const router = useRouter();
  const key = useContext(VisitContext);
  if (key === null) throw new Error('usePreventDismiss must be called inside a screen of the router.');
  const latest = useRef(onPrevented);
  useLayoutEffect(() => {
    latest.current = onPrevented;
  });
  useLayoutEffect(() => {
    if (when) return router.preventDismiss(key, () => latest.current());
  }, [router, key, when]);
}

// The router shows a screen when its component is there. Only the first one can be drawn before that, empty.
const Page = memo(function Page({ screen: { entry, route } }) {
  return entry.component ? createElement(entry.component, { route }) : null;
});

function renderScreen(screen) {
  return createElement(VisitContext.Provider, { value: screen.key }, createElement(Page, { screen }));
}

export function RouterProvider({ router }) {
  const [screens, setScreens] = useState(router.read);
  const [nativeScreens, setNativeScreens] = useState(false);
  useLayoutEffect(() => {
    if (hasNativeScreens()) setNativeScreens(true);
    return router.connect(setScreens);
  }, [router]);
  const layout = router.layout();
  if (layout) {
    return createElement(
      RouterContext.Provider,
      { value: router },
      layout.stacks.map(({ id, stackId, screens }) =>
        createElement(ScreenStack, {
          key: stackId,
          stackId,
          active: layout.active === id,
          screens,
          renderScreen,
          onDismiss: router.dismiss,
          onDismissPrevented: router.dismissPrevented,
        }),
      ),
      createElement(TabBar, {
        tabs: layout.bar,
        selected: layout.active,
        hidden: nativeScreens ? layout.stackHidden : layout.hidden,
        onSelect: router.switchTab,
      }),
    );
  }
  return createElement(
    RouterContext.Provider,
    { value: router },
    createElement(ScreenStack, {
      screens,
      renderScreen,
      onDismiss: router.dismiss,
      onDismissPrevented: router.dismissPrevented,
    }),
  );
}
