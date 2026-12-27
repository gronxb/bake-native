import type { BakeExtractPathParams, BakeGroupOptions, BakeRouteOptions, BakeScreenRoute } from '@bake-native/core';
import type { ScreenTemplateName, ScreenTransitionFor } from '@bake-native/screens';

export type {
  BuiltInScreenTemplateName,
  BuiltInScreenTransition,
  CustomScreenTransitionContextMap,
  FadeFromEdgeScreenTemplateName,
  FadeFromEdgeScreenTransitionContext,
  ScreenReplaceAnimation,
  ScreenTemplateName,
  ScreenTransition,
  ScreenTransitionBezier,
  ScreenTransitionEasing,
  ScreenTransitionEasingName,
  ScreenTransitionFor,
  ScreenTransitionLength,
  TimedScreenTemplateName,
  TimedScreenTransitionContext,
  UntimedScreenTemplateName,
  UntimedScreenTransitionContext,
  ZoomScreenTransitionContext,
} from '@bake-native/screens';
export { setScreenGroup } from '@bake-native/core';

type Search = Readonly<Record<string, string>>;
export interface RouteProps<Path extends string, Query extends Search = Record<string, never>> {
  /** This visit keeps the same key and parameters while another screen is on top. */
  readonly route: BakeScreenRoute<Path, BakeExtractPathParams<Path>, Query> & { readonly key: string };
}

type RouterVisit = BakeScreenRoute<string, Search, Search> & { readonly key: string };
export interface RouterState {
  readonly activeTab: string | null;
  /** Visits in order, starting with the root. */
  readonly routes: readonly RouterVisit[];
  /** Zero-based index of the focused visit. */
  readonly index: number;
  /** The same visit as routes[index]. */
  readonly current: RouterVisit;
  readonly canGoBack: boolean;
}

type Route<Path extends string = string, Query extends Search = Search> = {
  readonly __bnKind: 'route';
  readonly path: Path;
  readonly __bnRoute: { readonly defaultSearch: Query };
};

type Group<Name extends string = string, Routes extends Entries = Entries> = {
  readonly __bnKind: 'group';
  default(flag?: boolean): Group<Name, Routes>;
  bake(flag: boolean): Group<Name, Routes>;
  readonly name: Name;
  readonly __bnGroup: { readonly routes: Routes };
};

type RouteOptions<Path extends `/${string}`, Query extends Search> = Pick<
  BakeRouteOptions<Path>,
  'defaultParams' | 'default' | 'bake'
> & { defaultSearch?: Query };
type RouteComponent<Path extends string, Query extends Search> = (props: RouteProps<Path, Query>) => unknown;
type RouteModule<Path extends string, Query extends Search> =
  | RouteComponent<Path, Query>
  | { readonly default: RouteComponent<Path, Query> };

export function route<Path extends `/${string}`, Query extends Search = Record<string, never>>(
  path: Path,
  options: RouteOptions<Path, Query> & { component: RouteComponent<Path, Query> },
): Route<Path, NoInfer<Query>>;
/** A route whose file is loaded when it opens: `lazy: () => import('./About')`. */
export function route<Path extends `/${string}`, Query extends Search = Record<string, never>>(
  path: Path,
  options: RouteOptions<Path, Query> & {
    lazy: () => RouteModule<Path, Query> | Promise<RouteModule<Path, Query>>;
  },
): Route<Path, NoInfer<Query>>;

type Tab<Id extends string = string, Routes extends readonly Route[] = readonly Route[]> = {
  readonly id: Id;
  readonly routes: Routes;
  readonly title: string;
  readonly icon: string;
  readonly hideTabBarOn: readonly string[];
};
type Tabs<Items extends readonly Tab[] = readonly Tab[]> = { readonly __bnKind: 'tabs'; readonly items: Items };
type Entries = readonly Route[] | readonly [Tabs];

export function tab<const Id extends string, const R extends readonly Route[]>(
  id: Id,
  options: { title: string; icon: string; routes: R; hideTabBarOn?: readonly NoInfer<R[number]['path']>[] },
): Tab<Id, R>;
export function tabs<const Items extends readonly Tab[]>(items: Items): Tabs<Items>;
export function group<Name extends string, const R extends Entries>(
  name: Name,
  routes: R,
  options?: BakeGroupOptions,
): Group<Name, R>;

type Members<E> = E extends Group ? E['__bnGroup']['routes'][number] : E;
type Routes<E> = E extends Tabs ? E['items'][number]['routes'][number] : E extends Route ? E : never;
type TabIds<E> = E extends Tabs ? E['items'][number]['id'] : never;
type Table = Record<string, Search>;
// Without an application route table a hook still accepts string path parameters.
type Destination<T extends Table, Name extends ScreenTemplateName = 'default'> = string extends keyof T
  ? [path: string, options?: Options<Search, Name> & { params?: Search }]
  : {
      [Path in keyof T & string]: Path extends `${string}/$${string}`
        ? [path: Path, options: Options<T[Path], Name> & { params: BakeExtractPathParams<Path> }]
        : [path: Path, options?: Options<T[Path], Name>];
    }[keyof T & string];

interface Options<Query extends Search, Name extends ScreenTemplateName = 'default'> {
  search?: Partial<Query>;
  transition?: ScreenTransitionFor<Name>;
}

declare const routerBrand: unique symbol;
export interface Router<T extends Table = Table, TabId extends string = string> {
  switchTab(id: TabId): void;
  readonly [routerBrand]: true;
  /** A new visit, even when the path and params are unchanged. */
  push<const Name extends ScreenTemplateName = 'default'>(...destination: Destination<T, Name>): void;
  /** Replace the current visit, starting with fresh component state. */
  replace<const Name extends ScreenTemplateName = 'default'>(...destination: Destination<T, Name>): void;
  /** Start a new stack with a single fresh visit. */
  reset<const Name extends ScreenTemplateName = 'default'>(...destination: Destination<T, Name>): void;
  /** Remove up to count visits, stopping at the root. Defaults to one. Invalid counts do nothing. */
  pop(count?: number): void;
  /** Return to the original root, keeping its component state. */
  popToTop(): void;
  /** At the root this is a no-op. */
  back(): void;
  canGoBack(): boolean;
}

/** Create the app's memory stack at module scope, then mount one RouterProvider. */
export function createRouter<const Entries extends readonly (Route | Group)[] | readonly [Tabs]>(
  entries: Entries,
  options?: {
    default?: Routes<Members<Entries[number]>>['path'];
    defaultGroup?: Extract<Entries[number], Group>['name'];
    notFound?: () => unknown;
  },
): Router<
  { [R in Routes<Members<Entries[number]>> as R['path']]: R['__bnRoute']['defaultSearch'] },
  TabIds<Members<Entries[number]>>
>;
