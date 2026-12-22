export type BakeScreenDefaultParams = Readonly<Record<string, string>>;

type PathParamNames<Path extends string> = Path extends `${string}/$${infer Param}/${infer Rest}`
  ? Param | PathParamNames<`/${Rest}`>
  : Path extends `${string}/$${infer Param}`
    ? Param
    : never;

/** Extract `$param` segment names from a route path pattern (`'/thread/$id'` -> `{ readonly id: string }`). */
export type BakeExtractPathParams<Path extends string> = Path extends `${string}/$${string}`
  ? Readonly<Record<PathParamNames<Path>, string>>
  : Readonly<Record<string, never>>;

export type BakeRouteParams<
  Path extends string,
  DefaultParams extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
> = Readonly<BakeExtractPathParams<Path> & DefaultParams>;

export interface BakeScreenRoute<
  Path extends string = string,
  Params extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
  Search extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
> {
  /** Canonical route path pattern (e.g. `'/thread/$id'` or `'/login'`). */
  readonly path: Path;
  /** Alias for `path`. */
  readonly name: Path;
  /** Group this route belongs to, or `null` for top-level public routes. */
  readonly group: string | null;
  /** Path `$param` segments extracted on Frame 0 (defaults from `defaultParams`). */
  readonly params: Readonly<Params>;
  /** Query string parameters allowlisted and bound on Frame 0 (defaults from `defaultSearch`). */
  readonly search: Readonly<Search>;
}

export interface BakeRouterScreenProps<
  Path extends string = string,
  Params extends BakeScreenDefaultParams = BakeExtractPathParams<Path>,
  Search extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
> {
  /** Route metadata (`path`, `name`, `group`, path `params`, and query `search`). */
  readonly route: BakeScreenRoute<Path, Params, Search>;
}

export interface BakeRouteOptions<
  Path extends string = string,
  DefaultSearch extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
  Result = unknown,
> {
  /** Screen component receiving `{ route: { path, name, group, params, search } }`. */
  readonly component?: (props: BakeRouterScreenProps<Path, BakeExtractPathParams<Path>, DefaultSearch>) => Result;
  /** Lazy module loader (`() => import('./screens/Detail')`) split into an on-demand `.hbc` chunk on native. */
  readonly lazy?: () =>
    | Promise<
        | {
            readonly default: (
              props: BakeRouterScreenProps<Path, BakeExtractPathParams<Path>, DefaultSearch>,
            ) => Result;
          }
        | ((props: BakeRouterScreenProps<Path, BakeExtractPathParams<Path>, DefaultSearch>) => Result)
      >
    | { readonly default: (props: BakeRouterScreenProps<Path, BakeExtractPathParams<Path>, DefaultSearch>) => Result }
    | ((props: BakeRouterScreenProps<Path, BakeExtractPathParams<Path>, DefaultSearch>) => Result);
  /** Default string values for `$param` path segments declared in `path` (baked into `route.params`). */
  readonly defaultParams?: Partial<BakeExtractPathParams<Path>>;
  /** Default string values for query parameters (also declares the Frame-0 `route.search` allowlist). */
  readonly defaultSearch?: DefaultSearch;
  /** Whether to bake `frames/<slug>.baked` for 1-frame launch (default inherits group `bake`, or `true`). */
  readonly bake?: boolean;
  /**
   * `'empty'`: this screen shows nothing on its first screen, on purpose. `bake build` then accepts the
   * empty first screen, and fails when the screen does show something.
   */
  readonly firstScreen?: 'empty';
  /** Mark this route as the default within its group (or top-level when ungrouped). */
  readonly default?: boolean;
}

export interface BakeRouteDescriptor<
  Path extends string = string,
  Params extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
  Search extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
> {
  readonly __bnKind: 'route';
  readonly path: Path;
  /** Return a new route descriptor with default values for path `$param` segments. */
  defaultParams(params: Partial<BakeExtractPathParams<Path>>): BakeRouteDescriptor<Path, Params, Search>;
  /** Return a new route descriptor with additional Frame-0 `defaultSearch` query parameters. */
  defaultSearch<const Extra extends BakeScreenDefaultParams>(
    search: Extra,
  ): BakeRouteDescriptor<Path, Params, Readonly<Search & Extra>>;
  /** Return a new route descriptor with explicit `bake` setting (`false` skips static snapshot baking). */
  bake(flag: boolean): BakeRouteDescriptor<Path, Params, Search>;
  /** Return a new route descriptor marked as default within its group (or top-level). */
  default(flag?: boolean): BakeRouteDescriptor<Path, Params, Search>;
}

export interface BakeGroupOptions {
  /** Default `bake` setting for routes in this group (default `true`; individual routes may override). */
  readonly bake?: boolean;
  /** Mark this group as the default launch group when no saved group is stored. */
  readonly default?: boolean;
}

export interface BakeGroupDescriptor<Name extends string = string> {
  readonly __bnKind: 'group';
  readonly name: Name;
  /** Return a new group descriptor with group-wide default `bake` setting. */
  bake(flag: boolean): BakeGroupDescriptor<Name>;
  /** Return a new group descriptor marked as `defaultGroup`. */
  default(flag?: boolean): BakeGroupDescriptor<Name>;
}

export type BakeScreenEntry = BakeRouteDescriptor<any, any> | BakeGroupDescriptor<any>;

export interface BakeScreenRenderProps<
  Name extends string = string,
  Params extends BakeScreenDefaultParams = BakeScreenDefaultParams,
> {
  /** Active launch screen name. */
  readonly screen: Name;
  /** Type-safe frame-0 parameter binder scoped to this screen's `defaultParams` keys (always returns `string`). */
  readonly bakedParam: <K extends keyof Params & string>(key: K, fallback?: string) => string;
}

export interface BakeScreenDefinition<
  Name extends string = string,
  Params extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
> {
  /** Mark this screen as the default when no explicit screen is requested. At most one screen may set `default: true`. */
  readonly default?: boolean;
  /** Whether to bake `frames/<name>.baked` for 1-frame launch (default `true`). Set `false` to boot Hermes directly. */
  readonly bake?: boolean;
  /**
   * `'empty'`: this screen shows nothing on its first screen, on purpose. `bake build` then accepts the
   * empty first screen, and fails when the screen does show something.
   */
  readonly firstScreen?: 'empty';
  /** Default fallback string values for frame-0 parameters. */
  readonly defaultParams?: Params;
  /** Screen component receiving `{ bakedParam, screen }` with key-checked `bakedParam`. */
  readonly component: (props: BakeScreenRenderProps<Name, Params>) => unknown;
}

export interface BakeScreenOptions<Params extends BakeScreenDefaultParams = BakeScreenDefaultParams> {
  /** Mark this screen as the default when no explicit screen is requested. At most one screen may set `default: true`. */
  readonly default?: boolean;
  /** Whether to bake `frames/<name>.baked` for 1-frame launch (default `true`). Set `false` to boot Hermes directly. */
  readonly bake?: boolean;
  /**
   * `'empty'`: this screen shows nothing on its first screen, on purpose. `bake build` then accepts the
   * empty first screen, and fails when the screen does show something.
   */
  readonly firstScreen?: 'empty';
  /** Default fallback string values for frame-0 parameters. */
  readonly defaultParams?: Params;
}

export interface BakeScreenHandle<
  Name extends string = string,
  Params extends BakeScreenDefaultParams = BakeScreenDefaultParams,
> {
  /** Registered launch screen name. */
  readonly name: Name;
  /** Frozen copy of this screen's `defaultParams`. */
  readonly defaultParams: Readonly<Params>;
  /** Type-safe frame-0 parameter binder scoped to this screen's `defaultParams` keys (always returns `string`). */
  bakedParam<K extends keyof Params & string>(key: K, fallback?: string): string;
  /** Build a web/deep-link query string for this screen (`"photo?title=Kyoto"`). */
  url(params?: Partial<Record<keyof Params & string, string>>): string;
}

export interface BakeResolveScreenOptions {
  readonly screens: readonly string[] | Readonly<Record<string, { readonly group?: string | null } | unknown>>;
  readonly defaultScreen?: string | null;
  readonly defaultGroup?: string | null;
  readonly groups?: Readonly<Record<string, { readonly default: string }>> | null;
  readonly hasNotFound?: boolean;
  readonly notFound?: unknown;
}

export type BakeScreenResolution =
  | {
      readonly kind: 'screen';
      readonly screen: string;
      readonly group: string | null;
      readonly allowParams: boolean;
      readonly pathParams: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: 'notFound';
      readonly screen: '__notFound';
      readonly group: string | null;
      readonly allowParams: false;
      readonly pathParams: Readonly<Record<string, string>>;
      readonly reason: string;
    }
  | {
      readonly kind: 'error';
      readonly screen: null;
      readonly group: string | null;
      readonly allowParams: false;
      readonly pathParams: Readonly<Record<string, string>>;
      readonly reason: string;
    };

/**
 * Declare a route with a path pattern (`'/login'`, `'/thread/$id'`) and `{ component, defaultParams?, defaultSearch?, bake?, firstScreen?, default? }`.
 */
export function route<
  const Path extends `/${string}`,
  const DefaultSearch extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
>(
  path: Path,
  options: BakeRouteOptions<Path, DefaultSearch>,
): BakeRouteDescriptor<Path, BakeExtractPathParams<Path>, DefaultSearch>;

/**
 * Declare a mutually-exclusive launch screen group (`group('auth', [route('/main', MainScreen)])`).
 */
export function group<const Name extends string>(
  name: Name,
  routes: readonly BakeRouteDescriptor<any, any>[],
  options?: BakeGroupOptions,
): BakeGroupDescriptor<Name>;

/** Compute the deterministic safe `.baked` relative filename for a route pattern or screen ID. */
export function routeFrameFile(routeKey: string): string;

/**
 * Register a co-located launch screen with consistent `{ component, defaultParams?, bake?, firstScreen?, default? }` descriptor.
 */
export function registerScreen<
  Name extends string,
  const Params extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
>(name: Name, definition: BakeScreenDefinition<Name, Params>): BakeScreenHandle<Name, Params>;

/**
 * Register a launch screen component in code without requiring `screens` in `bake.config.ts`.
 */
export function registerScreen<
  Name extends string,
  const Params extends BakeScreenDefaultParams = Readonly<Record<string, never>>,
  C = unknown,
>(name: Name, component: C, options?: BakeScreenOptions<Params>): BakeScreenHandle<Name, Params>;

/**
 * The active launch screen/route path for this root, resolved synchronously before frame 0.
 */
export function screen(): string;

/** The active launch screen/route paths from `createRouter(...)`, `registerScreen(...)`, or `bake.config.ts`. */
export function screens(): readonly string[];

/** The active screen group (e.g. `'guest'` or `'auth'`), or `null` when no groups are declared. */
export function screenGroup(): string | null;

/** The declared screen group names from `createRouter(...)`, frozen (`[]` when none). */
export function screenGroups(): readonly string[];

/**
 * Persist the active screen group synchronously for subsequent frame-0 cold launches AND notify
 * active screen subscribers (React, Octane, or custom renderers) to re-render immediately into
 * the new group's default screen. Pass `null` or `''` to reset to `defaultGroup`.
 */
export function setScreenGroup(name: string | null): void;

/**
 * Subscribe to runtime `setScreenGroup(...)` transitions (framework-agnostic pub/sub).
 * Returns an unsubscribe function.
 */
export function subscribeScreenGroup(listener: (group: string | null) => void): () => void;

/**
 * Bind a frame-0 string parameter by key so it is substituted into the baked snapshot
 * BEFORE Hermes starts.
 */
export function bakedParam(key: string, fallback?: string): string;

/**
 * Resolve a launch request deterministically and fail-closed, matching Rust
 * `bake-core::screen::resolve_screen`.
 */
export function resolveScreen(
  explicit: string | null | undefined,
  manifest: BakeResolveScreenOptions,
): BakeScreenResolution;
export function resolveScreen(
  explicit: string | null | undefined,
  savedGroup: string | null | undefined,
  manifest: BakeResolveScreenOptions,
): BakeScreenResolution;
