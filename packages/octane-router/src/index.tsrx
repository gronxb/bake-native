import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'octane';
import { TabBar } from '@bake-native/octane/ui';
import { ScreenStack } from '@bake-native/octane/screens';
import { hasNativeScreens } from '@bake-native/screens';
import { resolveRouteComponent } from '@bake-native/core/host';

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

function RoutePage({ screen }) @{
  const Component = resolveRouteComponent(screen.entry);
  @if (Component) {
    <VisitContext value={screen.key}>
      <Component route={screen.route} />
    </VisitContext>
  }
}

const Page = memo(RoutePage);

export function RouterProvider({ router }) @{
  const [screens, setScreens] = useState(router.read);
  const [nativeScreens, setNativeScreens] = useState(false);
  useLayoutEffect(() => {
    if (hasNativeScreens()) setNativeScreens(true);
    return router.connect(setScreens);
  }, [router]);
  const layout = router.layout();
  <RouterContext value={router}>
    @if (layout) {
      <>
      @for (const stack of layout.stacks; key stack.stackId) {
        <ScreenStack stackId={stack.stackId} active={layout.active === stack.id} screens={stack.screens} renderScreen={(screen) => <Page screen={screen} />} onDismiss={router.dismiss} onDismissPrevented={router.dismissPrevented} />
      }
      <TabBar
        tabs={layout.bar}
        selected={layout.active}
        hidden={nativeScreens ? layout.stackHidden : layout.hidden}
        onSelect={router.switchTab}
      />
      </>
    } @else {
      <ScreenStack screens={screens} renderScreen={(screen) => <Page screen={screen} />} onDismiss={router.dismiss} onDismissPrevented={router.dismissPrevented} />
    }
  </RouterContext>
}
