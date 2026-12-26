import type { ReactElement } from 'react';
import type { BakeRouteOptions } from '@bake-native/core';
import type { RouterState, Router, RouteProps, route as defineRoute } from '@bake-native/router-core';

export {
  createRouter,
  group,
  tab,
  tabs,
  setScreenGroup,
  type BuiltInScreenTemplateName,
  type BuiltInScreenTransition,
  type CustomScreenTransitionContextMap,
  type FadeFromEdgeScreenTemplateName,
  type FadeFromEdgeScreenTransitionContext,
  type RouteProps,
  type Router,
  type RouterState,
  type ScreenReplaceAnimation,
  type ScreenTemplateName,
  type ScreenTransition,
  type ScreenTransitionBezier,
  type ScreenTransitionEasing,
  type ScreenTransitionEasingName,
  type ScreenTransitionFor,
  type ScreenTransitionLength,
  type TimedScreenTemplateName,
  type TimedScreenTransitionContext,
  type UntimedScreenTemplateName,
  type UntimedScreenTransitionContext,
  type ZoomScreenTransitionContext,
} from '@bake-native/router-core';
type LazyScreen<Path extends string, Query extends Record<string, string>> = (
  props: RouteProps<Path, Query>,
) => unknown;
type LazyModule<Path extends string, Query extends Record<string, string>> =
  | LazyScreen<Path, Query>
  | { default: LazyScreen<Path, Query> };

export declare const route: typeof defineRoute & {
  <Path extends `/${string}`, Query extends Record<string, string> = Record<string, never>>(
    path: Path,
    options: Pick<BakeRouteOptions<Path>, 'defaultParams' | 'default' | 'bake'> & {
      defaultSearch?: Query;
      lazy: () => LazyModule<Path, Query> | Promise<LazyModule<Path, Query>>;
    },
  ): ReturnType<typeof defineRoute<Path, Query>>;
};

export declare function RouterProvider(props: { router: Router }): ReactElement;
/** Read the closest provider's router. Pass the app router type to check destinations and parameters. */
export declare function useRouter<R extends Router = Router>(): R;

/** Subscribe to the whole history or select a value compared with Object.is. */
export declare function useRouterState(): RouterState;
export declare function useRouterState<T>(selector: (state: RouterState) => T): T;
/** True only for the current visit, including when the same route appears twice. */
export declare function useIsFocused(): boolean;
/**
 * While `when` is true, a native back (swipe, system back, the back button of the bar) leaves this screen alone and calls
 * `onPrevented` for each try. `router.back()` and the other calls of the app still work. iOS and Android only. It has no
 * effect on the first screen, where back belongs to the host.
 */
export declare function usePreventDismiss(when: boolean, onPrevented: () => void): void;
