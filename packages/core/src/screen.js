// Launch screens: TanStack-Router / Zod-style declarative route & group DSL (`route('/thread/$id', ...)`,
// `group('auth', [...])`, `createRouter([...], { notFound })`) baked into a single `app.hbc` alongside
// per-route `frames/<slug>.baked` (with per-route and per-group `bake: false` opt-out), optional terminal
// `frames/__notFound.baked`, mutually-exclusive `groups` persisted synchronously across launches
// (`setScreenGroup()` / `screenGroup()`), and Frame-0 `$param` + `defaultParams` substitution before Hermes boots.
//
// Core is 100% framework-agnostic (zero React or Octane imports). Renderer adapters subscribe to
// `subscribeScreenGroup(listener)` to re-render immediately when `setScreenGroup(name)` is called.

const SCREEN_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const PARAM_SEG_RE = /^\$([A-Za-z_][A-Za-z0-9_]*)$/;
const PARAM_KEY_RE = /^[A-Za-z0-9_.-]+$/;
const WEB_GROUP_KEY = 'bakenative.screenGroup';

export const NOT_FOUND_SCREEN = '__notFound';

export const BAKED_PARAM_START = '\u001Ebn:param:';
export const BAKED_PARAM_SEP = '\u001F';
export const BAKED_PARAM_END = '\u001E';

/** Declared launch screens from bake.config.ts (`__BAKE_SCREENS__`), frozen. */
const DECLARED = Object.freeze(typeof __BAKE_SCREENS__ === 'undefined' ? [] : [...__BAKE_SCREENS__]);

/** Default screen from bake.config.ts (`__BAKE_DEFAULT_SCREEN__`), or first declared, or `'default'`. */
const DEFAULT_SCREEN =
  typeof __BAKE_DEFAULT_SCREEN__ !== 'undefined' && __BAKE_DEFAULT_SCREEN__
    ? __BAKE_DEFAULT_SCREEN__
    : (DECLARED[0] ?? 'default');

/** Code-registered screens via `registerScreen(...)` / `createRouter(...)`. */
const registered = new Map();
const registeredGroups = new Map();
let registeredDefault = null;
let registeredDefaultGroup = null;
let registeredNotFoundComponent = null;
let registeredNamesCache = null;
let registeredGroupNamesCache = null;

/** Runtime group override set by `setScreenGroup(...)` after launch (`undefined` until called). */
let runtimeGroupOverride;
const groupListeners = new Set();

let resolved;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isComponentLike(v) {
  if (typeof v === 'function') return true;
  if (v && typeof v === 'object' && typeof v.$$typeof === 'symbol') return true;
  return false;
}

export function isBakePreview() {
  const g = globalThis;
  return g.__bakeBakePreview === true || g.__bakeBaking === true;
}

/**
 * Validate and parse a route path pattern (`'/login'`, `'/thread/$id'`, `'/'`).
 * Rejects trailing slashes (except `'/'`), empty middle segments, invalid characters, and duplicate `$param` names.
 */
export function parseRoutePath(rawPath, contextLabel = 'route(path)') {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new RangeError(`${contextLabel}: path must be a non-empty string starting with "/"`);
  }
  if (!rawPath.startsWith('/')) {
    throw new RangeError(
      `${contextLabel}: path ${JSON.stringify(rawPath)} must start with "/" (e.g. "/login" or "/thread/$id")`,
    );
  }
  if (rawPath === '/') {
    return { path: '/', segments: [], paramNames: [], structuralKey: '/' };
  }
  if (rawPath.endsWith('/')) {
    throw new RangeError(`${contextLabel}: path ${JSON.stringify(rawPath)} must not have a trailing "/"`);
  }
  const segments = rawPath.slice(1).split('/');
  const paramNames = [];
  const seenParams = new Set();
  const structural = [];
  for (const seg of segments) {
    if (!seg) {
      throw new RangeError(`${contextLabel}: path ${JSON.stringify(rawPath)} contains an empty segment`);
    }
    const pm = PARAM_SEG_RE.exec(seg);
    if (pm) {
      const pName = pm[1];
      if (seenParams.has(pName)) {
        throw new RangeError(`${contextLabel}: path ${JSON.stringify(rawPath)} repeats dynamic param "$${pName}"`);
      }
      seenParams.add(pName);
      paramNames.push(pName);
      structural.push('$');
    } else if (SCREEN_ID_RE.test(seg)) {
      structural.push(seg);
    } else {
      throw new RangeError(
        `${contextLabel}: invalid segment ${JSON.stringify(seg)} in ${JSON.stringify(rawPath)} (use lowercase [a-z0-9_-] or $paramName)`,
      );
    }
  }
  return {
    path: rawPath,
    segments,
    paramNames,
    structuralKey: `/${structural.join('/')}`,
  };
}

/**
 * Deterministic, filename-safe `.baked` relative path for any screen ID or route pattern.
 * Matches Rust `bake-core::screen::route_frame_file` bit-for-bit:
 * - `'login'` / `'/login'`     -> `'frames/login.baked'`
 * - `'/'`                      -> `'frames/__index.baked'`
 * - `'/thread/$id'`            -> `'frames/thread__param_id.baked'`
 * - `'/users/$userId/posts'`   -> `'frames/users__param_userId__posts.baked'`
 */
export function routeFrameFile(routeKey) {
  const trimmed = String(routeKey ?? '').replace(/^\/+|\/+$/g, '');
  if (!trimmed) return 'frames/__index.baked';
  const segs = trimmed.split('/');
  if (segs.length === 1 && !segs[0].startsWith('$')) {
    return `frames/${segs[0]}.baked`;
  }
  const slug = segs.map((s) => (s.startsWith('$') ? `param_${s.slice(1)}` : s)).join('__');
  return `frames/${slug}.baked`;
}

/** Split an incoming runtime screen/path request into safe decoded segments, or `null` if invalid. */
function splitRequestPath(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes('\\') || trimmed.includes('\0') || /[\x00-\x1f]/.test(trimmed)) return null;
  if (trimmed === '/') return [];
  let inner = trimmed;
  if (inner.startsWith('/')) inner = inner.slice(1);
  if (inner.endsWith('/')) inner = inner.slice(0, -1);
  if (!inner) return [];
  const segs = inner.split('/');
  for (const s of segs) {
    if (!s || s === '.' || s === '..') return null;
  }
  return segs;
}

/** Split a manifest screen/route key into pattern segments. */
function splitPatternKey(key) {
  if (key === '/') return [];
  const inner = key.replace(/^\/+|\/+$/g, '');
  if (!inner) return [];
  return inner.split('/');
}

/** Match request segments against a declared route pattern. Returns specificity score + extracted params, or null. */
function matchPattern(patternKey, reqSegs) {
  const patSegs = splitPatternKey(patternKey);
  if (patSegs.length !== reqSegs.length) return null;
  let staticCount = 0;
  const staticMask = [];
  const params = Object.create(null);
  for (let i = 0; i < patSegs.length; i++) {
    const p = patSegs[i];
    const r = reqSegs[i];
    if (p.startsWith('$') && p.length > 1) {
      params[p.slice(1)] = r;
      staticMask.push(0);
    } else if (p === r) {
      staticCount++;
      staticMask.push(1);
    } else {
      return null;
    }
  }
  return { staticCount, staticMask, params };
}

function isMoreSpecific(a, b) {
  if (a.staticCount !== b.staticCount) return a.staticCount > b.staticCount;
  const len = Math.min(a.staticMask.length, b.staticMask.length);
  for (let i = 0; i < len; i++) {
    if (a.staticMask[i] !== b.staticMask[i]) return a.staticMask[i] > b.staticMask[i];
  }
  return false;
}

function parseStringMap(rawMap, fieldName, contextLabel) {
  const out = Object.create(null);
  if (rawMap === undefined || rawMap === null) return out;
  if (!isPlainObject(rawMap)) {
    throw new TypeError(`${contextLabel}: ${fieldName} must be a plain object`);
  }
  for (const [k, v] of Object.entries(rawMap)) {
    if (!PARAM_KEY_RE.test(k)) {
      throw new RangeError(`${contextLabel}: ${fieldName} has invalid key ${JSON.stringify(k)}`);
    }
    if (typeof v !== 'string') {
      throw new TypeError(
        `${contextLabel}: ${fieldName}["${k}"] must be a string (frame-0 baked slots are string-only)`,
      );
    }
    out[k] = v;
  }
  return out;
}

function validatePathParamDefaults(rawDefaults, paramNames, path, contextLabel) {
  const parsed = parseStringMap(rawDefaults, 'defaultParams', contextLabel);
  const allowed = new Set(paramNames);
  for (const k of Object.keys(parsed)) {
    if (!allowed.has(k)) {
      throw new RangeError(
        `${contextLabel}: defaultParams["${k}"] is not a $param segment in path ${JSON.stringify(path)} (use defaultSearch for query parameters)`,
      );
    }
  }
  return parsed;
}

function makeRouteDescriptor(spec) {
  const desc = {
    __bnKind: 'route',
    __bnRoute: Object.freeze({
      ...spec,
      defaultParams: Object.freeze({ ...spec.defaultParams }),
      defaultSearch: Object.freeze({ ...spec.defaultSearch }),
    }),
    path: spec.path,
    defaultParams(extra) {
      const parsed = validatePathParamDefaults(
        extra,
        spec.paramNames,
        spec.path,
        `route(${JSON.stringify(spec.path)}).defaultParams`,
      );
      return makeRouteDescriptor({
        ...spec,
        defaultParams: { ...spec.defaultParams, ...parsed },
      });
    },
    defaultSearch(extra) {
      const parsed = parseStringMap(extra, 'defaultSearch', `route(${JSON.stringify(spec.path)}).defaultSearch`);
      return makeRouteDescriptor({
        ...spec,
        defaultSearch: { ...spec.defaultSearch, ...parsed },
      });
    },
    bake(flag) {
      if (typeof flag !== 'boolean') {
        throw new TypeError(`route(${JSON.stringify(spec.path)}).bake(flag): flag must be a boolean`);
      }
      return makeRouteDescriptor({ ...spec, bake: flag });
    },
    default(flag = true) {
      if (typeof flag !== 'boolean') {
        throw new TypeError(`route(${JSON.stringify(spec.path)}).default(flag): flag must be a boolean`);
      }
      return makeRouteDescriptor({ ...spec, isDefault: flag });
    },
  };
  return Object.freeze(desc);
}

/**
 * Declare a route with a path pattern (`'/login'`, `'/thread/$id'`) and `{ component, defaultParams?, defaultSearch?, bake?, default? }`.
 * Separates path segments (`defaultParams` -> `route.params`) from query parameters
 * (`defaultSearch` -> `route.search`), matching TanStack Router/Start ergonomics on Frame 0.
 */
export function route(path, options) {
  const parsed = parseRoutePath(path, `route(${JSON.stringify(path)})`);
  if (!isPlainObject(options)) {
    throw new TypeError(
      `route(${JSON.stringify(path)}): second argument must be an options object { component, defaultParams?, defaultSearch?, bake?, default? }`,
    );
  }
  const hasComponent = isComponentLike(options.component);
  const hasLazy = typeof options.lazy === 'function';
  const hasLoad = typeof options.__bnLoad === 'function';
  if (!hasComponent && !hasLazy && !hasLoad) {
    throw new TypeError(
      `route(${JSON.stringify(path)}): options.component must be a component (or provide options.lazy)`,
    );
  }
  const component = hasComponent ? options.component : null;
  const lazy = hasLazy ? options.lazy : null;
  const __bnLoad = hasLoad ? options.__bnLoad : null;
  const __bnExport = typeof options.__bnExport === 'string' ? options.__bnExport : null;
  let bake;
  let isDefault = false;
  const mergedParams = Object.create(null);
  const mergedSearch = Object.create(null);

  // Seed every `$param` in the path with `""` so Frame-0 slots always exist even without explicit defaultParams.
  for (const pName of parsed.paramNames) {
    mergedParams[pName] = '';
  }

  if (options.bake !== undefined) {
    if (typeof options.bake !== 'boolean') {
      throw new TypeError(`route(${JSON.stringify(path)}): bake must be a boolean`);
    }
    bake = options.bake;
  }
  if (options.default !== undefined) {
    if (typeof options.default !== 'boolean') {
      throw new TypeError(`route(${JSON.stringify(path)}): default must be a boolean`);
    }
    isDefault = options.default;
  }
  const explicitParams = validatePathParamDefaults(
    options.defaultParams,
    parsed.paramNames,
    parsed.path,
    `route(${JSON.stringify(path)})`,
  );
  Object.assign(mergedParams, explicitParams);
  const explicitSearch = parseStringMap(options.defaultSearch, 'defaultSearch', `route(${JSON.stringify(path)})`);
  Object.assign(mergedSearch, explicitSearch);

  return makeRouteDescriptor({
    path: parsed.path,
    segments: parsed.segments,
    paramNames: parsed.paramNames,
    structuralKey: parsed.structuralKey,
    component,
    lazy,
    __bnLoad,
    __bnExport,
    defaultParams: mergedParams,
    defaultSearch: mergedSearch,
    bake,
    isDefault,
  });
}

function makeGroupDescriptor(spec) {
  const desc = {
    __bnKind: 'group',
    __bnGroup: Object.freeze({
      ...spec,
      routes: Object.freeze([...spec.routes]),
    }),
    name: spec.name,
    bake(flag) {
      if (typeof flag !== 'boolean') {
        throw new TypeError(`group(${JSON.stringify(spec.name)}).bake(flag): flag must be a boolean`);
      }
      return makeGroupDescriptor({ ...spec, bake: flag });
    },
    default(flag = true) {
      if (typeof flag !== 'boolean') {
        throw new TypeError(`group(${JSON.stringify(spec.name)}).default(flag): flag must be a boolean`);
      }
      return makeGroupDescriptor({ ...spec, isDefault: flag });
    },
  };
  return Object.freeze(desc);
}

/**
 * Declare a mutually-exclusive launch screen group (`group('auth', [route('/main', MainScreen)])`).
 * Active group is persisted synchronously via `setScreenGroup(...)` and checked fail-closed on Frame 0.
 * Supports optional `{ bake?, default? }` options and immutable chaining (`.bake(false)`, `.default()`).
 */
export function group(name, routes, options) {
  if (typeof name !== 'string' || !SCREEN_ID_RE.test(name)) {
    throw new RangeError(`group(${JSON.stringify(name)}): group name must match ^[a-z0-9][a-z0-9_-]*$`);
  }
  if (!Array.isArray(routes) || routes.length === 0) {
    throw new RangeError(`group(${JSON.stringify(name)}): routes must be a non-empty array of route(...) descriptors`);
  }
  for (let i = 0; i < routes.length; i++) {
    if (!routes[i] || routes[i].__bnKind !== 'route' || !routes[i].__bnRoute) {
      throw new TypeError(`group(${JSON.stringify(name)}): routes[${i}] must be created with route(path, ...)`);
    }
  }
  let bake = true;
  let isDefault = false;
  if (options !== undefined && options !== null) {
    if (!isPlainObject(options)) {
      throw new TypeError(`group(${JSON.stringify(name)}): options must be a plain object`);
    }
    if (options.bake !== undefined) {
      if (typeof options.bake !== 'boolean') {
        throw new TypeError(`group(${JSON.stringify(name)}): bake must be a boolean`);
      }
      bake = options.bake;
    }
    if (options.default !== undefined) {
      if (typeof options.default !== 'boolean') {
        throw new TypeError(`group(${JSON.stringify(name)}): default must be a boolean`);
      }
      isDefault = options.default;
    }
  }
  return makeGroupDescriptor({ name, routes, bake, isDefault });
}

/**
 * Resolve a launch request deterministically and fail-closed, matching Rust
 * `bake-core::screen::resolve_screen` bit-for-bit (including `$param` segment matching & extraction).
 *
 * Accepts either:
 *   `resolveScreen(explicit, savedGroup, manifest)`
 *   `resolveScreen(explicit, manifest)` (shorthand when `savedGroup` is omitted)
 */
export function resolveScreen(explicit, savedGroupOrManifest, maybeManifest) {
  let savedGroup = null;
  let manifest = maybeManifest;
  if (maybeManifest === undefined && isPlainObject(savedGroupOrManifest)) {
    manifest = savedGroupOrManifest;
  } else if (typeof savedGroupOrManifest === 'string' && savedGroupOrManifest.length > 0) {
    savedGroup = savedGroupOrManifest;
  }

  const screenEntries = Object.create(null);
  const screenNames = [];
  if (Array.isArray(manifest?.screens)) {
    for (const name of manifest.screens) {
      screenNames.push(name);
      screenEntries[name] = { group: null };
    }
  } else if (manifest?.screens && typeof manifest.screens === 'object') {
    for (const [name, meta] of Object.entries(manifest.screens)) {
      screenNames.push(name);
      screenEntries[name] = {
        group: typeof meta?.group === 'string' && meta.group.length > 0 ? meta.group : null,
      };
    }
  }

  const groupsObj = isPlainObject(manifest?.groups) ? manifest.groups : null;
  const groupNames = groupsObj ? Object.keys(groupsObj) : [];
  const hasGroups = groupNames.length > 0;
  const hasNotFound = Boolean(manifest?.hasNotFound || manifest?.notFound);

  let activeGroup = null;
  if (hasGroups) {
    if (savedGroup && Object.prototype.hasOwnProperty.call(groupsObj, savedGroup)) {
      activeGroup = savedGroup;
    } else if (
      typeof manifest?.defaultGroup === 'string' &&
      Object.prototype.hasOwnProperty.call(groupsObj, manifest.defaultGroup)
    ) {
      activeGroup = manifest.defaultGroup;
    } else {
      activeGroup = groupNames[0];
    }
  }

  const failOrNotFound = (reason) =>
    hasNotFound
      ? { kind: 'notFound', screen: NOT_FOUND_SCREEN, group: activeGroup, allowParams: false, pathParams: {}, reason }
      : { kind: 'error', screen: null, group: activeGroup, allowParams: false, pathParams: {}, reason };

  const hasExplicit = typeof explicit === 'string' && explicit.trim().length > 0;
  if (hasExplicit) {
    const reqSegs = splitRequestPath(explicit);
    if (!reqSegs) {
      return failOrNotFound('unknown-screen');
    }
    let bestKey = null;
    let bestMatch = null;
    for (const key of screenNames) {
      const m = matchPattern(key, reqSegs);
      if (m && (!bestMatch || isMoreSpecific(m, bestMatch))) {
        bestKey = key;
        bestMatch = m;
      }
    }
    if (!bestKey || !bestMatch) {
      if (screenNames.length === 0) {
        return { kind: 'screen', screen: explicit.trim(), group: activeGroup, allowParams: true, pathParams: {} };
      }
      return failOrNotFound('unknown-screen');
    }
    const entryGroup = screenEntries[bestKey]?.group ?? null;
    if (entryGroup !== null && entryGroup !== activeGroup) {
      return failOrNotFound('inactive-group');
    }
    return {
      kind: 'screen',
      screen: bestKey,
      group: activeGroup,
      allowParams: true,
      pathParams: { ...bestMatch.params },
    };
  }

  if (hasGroups && activeGroup) {
    const groupDefault = groupsObj[activeGroup]?.default;
    if (typeof groupDefault === 'string' && Object.prototype.hasOwnProperty.call(screenEntries, groupDefault)) {
      const entryGroup = screenEntries[groupDefault]?.group ?? null;
      if (entryGroup === null || entryGroup === activeGroup) {
        return { kind: 'screen', screen: groupDefault, group: activeGroup, allowParams: false, pathParams: {} };
      }
    }
    return failOrNotFound('no-default-screen');
  }

  const defaultScreen =
    typeof manifest?.defaultScreen === 'string' && manifest.defaultScreen.length > 0
      ? manifest.defaultScreen
      : (screenNames[0] ?? null);
  if (
    defaultScreen &&
    (screenNames.length === 0 || Object.prototype.hasOwnProperty.call(screenEntries, defaultScreen))
  ) {
    return { kind: 'screen', screen: defaultScreen, group: activeGroup, allowParams: false, pathParams: {} };
  }
  return failOrNotFound('no-default-screen');
}

function syncRegisteredGlobal() {
  const names = Array.from(registered.keys());
  registeredNamesCache = Object.freeze(names);
  const groupNames = Array.from(registeredGroups.keys());
  registeredGroupNamesCache = Object.freeze(groupNames);
  const defGroup = registeredDefaultGroup ?? groupNames[0] ?? null;
  const def =
    registeredDefault ?? (defGroup ? registeredGroups.get(defGroup)?.defaultScreen : null) ?? names[0] ?? null;
  if (!names.length) {
    globalThis.__bnRegisteredScreens = null;
    return;
  }
  const paramsByScreen = Object.create(null);
  const searchByScreen = Object.create(null);
  const defaultParamsByScreen = Object.create(null);
  const defaultSearchByScreen = Object.create(null);
  const screenGroupsObj = Object.create(null);
  const filesObj = Object.create(null);
  const unbaked = [];
  let hasParams = false;
  let hasSearch = false;
  let hasScreenGroups = false;
  for (const [name, entry] of registered.entries()) {
    if (entry.bake === false) {
      unbaked.push(name);
    } else {
      filesObj[name] = entry.frameFile ?? routeFrameFile(name);
    }
    if (entry.group) {
      screenGroupsObj[name] = entry.group;
      hasScreenGroups = true;
    }
    const pKeys = Object.keys(entry.defaultParams ?? {}).sort();
    if (pKeys.length > 0) {
      paramsByScreen[name] = pKeys;
      defaultParamsByScreen[name] = { ...entry.defaultParams };
      hasParams = true;
    }
    const sKeys = Object.keys(entry.defaultSearch ?? {}).sort();
    if (sKeys.length > 0) {
      searchByScreen[name] = sKeys;
      defaultSearchByScreen[name] = { ...entry.defaultSearch };
      hasSearch = true;
    }
  }
  let groupsObj = null;
  if (groupNames.length > 0) {
    groupsObj = Object.create(null);
    for (const [gName, gMeta] of registeredGroups.entries()) {
      groupsObj[gName] = { default: gMeta.defaultScreen };
    }
  }
  globalThis.__bnRegisteredScreens = {
    names,
    defaultScreen: def,
    files: filesObj,
    ...(defGroup ? { defaultGroup: defGroup } : {}),
    ...(groupsObj ? { groups: groupsObj } : {}),
    ...(hasScreenGroups ? { screenGroups: screenGroupsObj } : {}),
    hasNotFound: registeredNotFoundComponent !== null,
    ...(unbaked.length > 0 ? { unbaked } : {}),
    ...(hasParams ? { params: paramsByScreen } : {}),
    ...(hasSearch ? { search: searchByScreen } : {}),
    ...(globalThis.__bakePrefetchProbe ? { defaultParamsByScreen, defaultSearchByScreen } : {}),
  };
}

/**
 * The component of a route entry when it is there: given, loaded before, or by a loader that answers at once
 * (a native chunk). Otherwise the promise of it. A load that failed is not kept: the next call asks again.
 */
export function resolveRouteComponent(entry) {
  if (!entry) return null;
  if (entry.component) return entry.component;
  if (entry.loading) return entry.loading;
  const loader = entry.__bnLoad || entry.lazy;
  if (typeof loader !== 'function') return null;
  const loaded = loader();
  if (typeof loaded?.then !== 'function') return (entry.component = componentOf(entry, loaded));
  const done = () => (entry.loading = undefined);
  entry.loading = Promise.resolve(loaded).then((module) => (entry.component = componentOf(entry, module)));
  entry.loading.then(done, done);
  return entry.loading;
}

function componentOf(entry, loaded) {
  if (isComponentLike(loaded)) return loaded;
  if (loaded && typeof loaded === 'object') {
    const named = [loaded[entry.__bnExport], loaded.default, loaded.App, ...Object.values(loaded)];
    const found = named.find(isComponentLike);
    if (found) return found;
  }
  throw new Error(`route(${JSON.stringify(entry.path)}): lazy route chunk did not export a component`);
}

/** Internal launch registration shared by router bindings. */
export function __configureScreenRouter(options) {
  registered.clear();
  registeredGroups.clear();
  registeredDefault = null;
  registeredDefaultGroup = options.defaultGroup ?? null;
  registeredNotFoundComponent = options.notFoundComponent ?? null;
  runtimeGroupOverride = undefined;

  if (Array.isArray(options.groups)) {
    for (const g of options.groups) {
      registeredGroups.set(g.name, {
        name: g.name,
        defaultScreen: g.defaultScreen,
        bake: g.bake !== false,
        screenNames: [...g.screenNames],
      });
    }
  }

  for (const entry of options.entries) {
    if (entry.isDefault) registeredDefault = entry.name;
    registered.set(entry.name, {
      name: entry.name,
      path: entry.path,
      frameFile: entry.frameFile,
      component: entry.component,
      isDefault: Boolean(entry.isDefault),
      bake: entry.bake !== false,
      group: entry.group ?? null,
      defaultParams: entry.defaultParams ?? Object.create(null),
      defaultSearch: entry.defaultSearch ?? Object.create(null),
    });
  }
  syncRegisteredGlobal();
  resolved = undefined;
}

/**
 * Shared framework-agnostic validator and normalizer for `createRouter(entries, options?)` across
 * React, Octane, and any future renderer. Accepts an array of `route(...)` and `group(...)` descriptors.
 */
export function normalizeScreensConfig(entriesArg, optionsArg) {
  if (!Array.isArray(entriesArg) || entriesArg.length === 0) {
    throw new TypeError(
      'createRouter(entries, options?): entries must be a non-empty array of route(...) / group(...)',
    );
  }
  const options = optionsArg === undefined || optionsArg === null ? {} : optionsArg;
  if (!isPlainObject(options)) {
    throw new TypeError('createRouter(entries, options?): options must be a plain object');
  }

  let notFoundComponent = null;
  if (options.notFound !== undefined && options.notFound !== null) {
    if (!isComponentLike(options.notFound)) {
      throw new TypeError('createRouter: options.notFound must be a component');
    }
    notFoundComponent = options.notFound;
  }

  const names = [];
  const seenPaths = new Set();
  const seenStructural = new Map();
  const seenFrameFiles = new Map();
  const seenGroups = new Set();
  const entries = [];
  const entryMap = Object.create(null);
  const screenManifestEntries = Object.create(null);
  const groups = [];
  const groupMap = Object.create(null);
  const groupManifestEntries = Object.create(null);

  let topLevelMarkedDefault = null;
  let markedDefaultGroup = null;

  const addRouteSpec = (rSpec, groupName, groupDefaultBake) => {
    const path = rSpec.path;
    if (seenPaths.has(path)) {
      throw new RangeError(`createRouter: duplicate route path ${JSON.stringify(path)}`);
    }
    if (seenStructural.has(rSpec.structuralKey)) {
      throw new RangeError(
        `createRouter: route ${JSON.stringify(path)} conflicts structurally with ${JSON.stringify(seenStructural.get(rSpec.structuralKey))}`,
      );
    }
    const bake = rSpec.bake !== undefined ? rSpec.bake : groupDefaultBake;
    const frameFile = routeFrameFile(path);
    if (bake && seenFrameFiles.has(frameFile)) {
      throw new RangeError(
        `createRouter: route ${JSON.stringify(path)} collides on frame filename "${frameFile}" with ${JSON.stringify(seenFrameFiles.get(frameFile))}`,
      );
    }
    seenPaths.add(path);
    seenStructural.set(rSpec.structuralKey, path);
    if (bake) seenFrameFiles.set(frameFile, path);
    names.push(path);

    const entry = {
      name: path,
      path,
      frameFile,
      component: rSpec.component,
      lazy: rSpec.lazy ?? null,
      __bnLoad: rSpec.__bnLoad ?? null,
      __bnExport: rSpec.__bnExport ?? null,
      isDefault: false,
      bake,
      group: groupName,
      defaultParams: rSpec.defaultParams,
      defaultSearch: rSpec.defaultSearch,
    };
    entries.push(entry);
    entryMap[path] = entry;
    screenManifestEntries[path] = { group: groupName };
    return entry;
  };

  for (let i = 0; i < entriesArg.length; i++) {
    const item = entriesArg[i];
    if (item && item.__bnKind === 'route' && item.__bnRoute) {
      const rSpec = item.__bnRoute;
      if (rSpec.isDefault) {
        if (topLevelMarkedDefault !== null) {
          throw new RangeError(
            `createRouter: at most one top-level route may call .default() (already set on ${JSON.stringify(topLevelMarkedDefault)})`,
          );
        }
        topLevelMarkedDefault = rSpec.path;
      }
      addRouteSpec(rSpec, null, true);
    } else if (item && item.__bnKind === 'group' && item.__bnGroup) {
      const gSpec = item.__bnGroup;
      if (seenGroups.has(gSpec.name)) {
        throw new RangeError(`createRouter: duplicate group name ${JSON.stringify(gSpec.name)}`);
      }
      seenGroups.add(gSpec.name);
      if (gSpec.isDefault) {
        if (markedDefaultGroup !== null) {
          throw new RangeError(
            `createRouter: at most one group may call .default() (already set on ${JSON.stringify(markedDefaultGroup)})`,
          );
        }
        markedDefaultGroup = gSpec.name;
      }

      const gScreenNames = [];
      let gMarkedDefault = null;
      for (const routeDesc of gSpec.routes) {
        const rSpec = routeDesc.__bnRoute;
        if (rSpec.isDefault) {
          if (gMarkedDefault !== null) {
            throw new RangeError(
              `createRouter: group(${JSON.stringify(gSpec.name)}) may mark at most one route .default() (already set on ${JSON.stringify(gMarkedDefault)})`,
            );
          }
          gMarkedDefault = rSpec.path;
        }
        addRouteSpec(rSpec, gSpec.name, gSpec.bake);
        gScreenNames.push(rSpec.path);
      }

      const gDefault = gMarkedDefault ?? gScreenNames[0];
      const gInfo = Object.freeze({
        name: gSpec.name,
        defaultScreen: gDefault,
        bake: gSpec.bake,
        screenNames: Object.freeze([...gScreenNames]),
      });
      groups.push(gInfo);
      groupMap[gSpec.name] = gInfo;
      groupManifestEntries[gSpec.name] = { default: gDefault };
    } else {
      throw new TypeError(`createRouter: entries[${i}] must be created with route(path, ...) or group(name, [...])`);
    }
  }

  let defaultGroup = null;
  if (groups.length > 0) {
    defaultGroup = options.defaultGroup ?? markedDefaultGroup ?? groups[0].name;
    if (typeof defaultGroup !== 'string' || !Object.prototype.hasOwnProperty.call(groupMap, defaultGroup)) {
      throw new RangeError(
        `createRouter: defaultGroup (${JSON.stringify(defaultGroup)}) is not one of the declared groups (${groups.map((g) => g.name).join(', ')})`,
      );
    }
  } else if (options.defaultGroup !== undefined && options.defaultGroup !== null) {
    throw new RangeError('createRouter: options.defaultGroup requires at least one group(...)');
  }

  let defaultName;
  const explicitDefault = options.default ?? (defaultGroup === null ? topLevelMarkedDefault : null);
  if (explicitDefault !== undefined && explicitDefault !== null) {
    if (typeof explicitDefault !== 'string' || !Object.prototype.hasOwnProperty.call(entryMap, explicitDefault)) {
      throw new RangeError(
        `createRouter: default (${JSON.stringify(explicitDefault)}) is not one of the declared routes (${names.join(', ')})`,
      );
    }
    if (defaultGroup !== null) {
      const targetGroup = entryMap[explicitDefault].group;
      if (targetGroup !== null && targetGroup !== defaultGroup) {
        throw new RangeError(
          `createRouter: default (${JSON.stringify(explicitDefault)}) belongs to group "${targetGroup}", not defaultGroup "${defaultGroup}"`,
        );
      }
    }
    defaultName = explicitDefault;
  } else if (defaultGroup !== null) {
    defaultName = groupMap[defaultGroup].defaultScreen;
  } else {
    defaultName = names[0];
  }

  entryMap[defaultName].isDefault = true;

  __configureScreenRouter({ entries, groups, defaultGroup, notFoundComponent });

  return {
    names: Object.freeze([...names]),
    defaultName,
    defaultGroup,
    groups: Object.freeze(groups),
    groupMap,
    entries,
    entryMap,
    screenManifestEntries,
    groupManifestEntries: groups.length > 0 ? groupManifestEntries : null,
    notFoundComponent,
  };
}

/**
 * Register a single launch screen in code without needing `screens` in `bake.config.ts`.
 * Descriptor shape: `registerScreen('photo', { component: PhotoScreen, defaultParams?: { ... }, bake?: boolean, default?: boolean })`
 */
export function registerScreen(name, componentOrDef, options) {
  if (typeof name !== 'string' || !SCREEN_ID_RE.test(name)) {
    throw new RangeError(`registerScreen(${JSON.stringify(name)}): screen name must match ^[a-z0-9][a-z0-9_-]*$`);
  }
  if (registered.has(name)) {
    throw new Error(`registerScreen(${JSON.stringify(name)}): screen "${name}" is already registered`);
  }

  let rawComponent;
  let opts;
  if (isPlainObject(componentOrDef) && Object.prototype.hasOwnProperty.call(componentOrDef, 'component')) {
    rawComponent = componentOrDef.component;
    opts = componentOrDef;
  } else {
    rawComponent = componentOrDef;
    opts = isPlainObject(options) ? options : null;
  }

  if (!isComponentLike(rawComponent)) {
    throw new TypeError(`registerScreen(${JSON.stringify(name)}): component must be a component function or object`);
  }

  const isDefault = opts?.default === true;
  if (isDefault && registeredDefault !== null) {
    throw new Error(
      `registerScreen(${JSON.stringify(name)}): at most one screen may set default: true (already set on "${registeredDefault}")`,
    );
  }
  if (opts?.bake !== undefined && typeof opts.bake !== 'boolean') {
    throw new TypeError(`registerScreen(${JSON.stringify(name)}): bake must be a boolean`);
  }
  const bake = opts?.bake !== undefined ? opts.bake : true;

  const rawDefaults = opts?.defaultParams !== undefined ? opts.defaultParams : opts?.initialParams;
  const defaultParams = parseStringMap(rawDefaults, 'defaultParams', `registerScreen(${JSON.stringify(name)})`);
  const frozenDefaults = Object.freeze({ ...defaultParams });

  const scopedBakedParam = (key, fallback) => {
    const fb =
      fallback !== undefined
        ? fallback
        : Object.prototype.hasOwnProperty.call(defaultParams, key)
          ? defaultParams[key]
          : undefined;
    return bakedParam(key, fb);
  };

  let mountedComponent = rawComponent;
  if (typeof rawComponent === 'function') {
    const wrapped = function BakeRegisteredScreen(props) {
      return rawComponent({ ...props, bakedParam: scopedBakedParam, screen: name });
    };
    wrapped.displayName = `BakeScreen(${name})`;
    mountedComponent = wrapped;
  }

  if (isDefault) registeredDefault = name;
  registered.set(name, {
    name,
    path: name,
    frameFile: routeFrameFile(name),
    component: mountedComponent,
    isDefault,
    bake,
    group: null,
    defaultParams,
    defaultSearch: Object.create(null),
  });
  syncRegisteredGlobal();
  resolved = undefined;

  return Object.freeze({
    name,
    defaultParams: frozenDefaults,
    bakedParam: scopedBakedParam,
    url(params) {
      if (!params || typeof params !== 'object') return name;
      const parts = [];
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null) continue;
        parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
      }
      return parts.length ? `${name}?${parts.join('&')}` : name;
    },
  });
}

/** Parse query string parameters from `globalThis.location.search` without referencing URLSearchParams. */
export function parseWebQuery() {
  const g = globalThis;
  let search;
  try {
    search = g.location?.search;
  } catch {
    return null;
  }
  if (typeof search !== 'string' || search.length < 2) return null;
  const raw = search[0] === '?' ? search.slice(1) : search;
  const out = Object.create(null);
  for (const part of raw.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    const rawVal = eq >= 0 ? part.slice(eq + 1) : '';
    let key;
    let val;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    } catch {
      key = rawKey;
    }
    if (!key) continue;
    try {
      val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
    } catch {
      val = rawVal;
    }
    out[key] = val;
  }
  return out;
}

export function queryScreenOnWeb() {
  const q = parseWebQuery();
  const s = q?.screen;
  return typeof s === 'string' && s.length > 0 ? s : null;
}

export function queryGroupOnWeb() {
  const q = parseWebQuery();
  const grp = q?.group;
  return typeof grp === 'string' && grp.length > 0 ? grp : null;
}

export function savedGroupOnWeb() {
  try {
    const v = globalThis.localStorage?.getItem(WEB_GROUP_KEY);
    return typeof v === 'string' && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

function currentDefaultScreen() {
  if (registered.size > 0) {
    return (
      registeredDefault ??
      (registeredDefaultGroup ? registeredGroups.get(registeredDefaultGroup)?.defaultScreen : null) ??
      registered.keys().next().value
    );
  }
  return DEFAULT_SCREEN;
}

/**
 * Subscribe to runtime `setScreenGroup(...)` transitions. Framework-agnostic pub/sub used by
 * `@bake-native/react`, `@bake-native/octane`, or custom renderers to re-render immediately.
 */
export function subscribeScreenGroup(listener) {
  if (typeof listener !== 'function') {
    throw new TypeError('subscribeScreenGroup(listener): listener must be a function');
  }
  groupListeners.add(listener);
  return () => {
    groupListeners.delete(listener);
  };
}

/**
 * The active screen group (e.g. `'guest'` or `'auth'`), or `null` when the app declares no groups.
 */
export function screenGroup() {
  if (runtimeGroupOverride !== undefined) {
    return runtimeGroupOverride ?? registeredDefaultGroup ?? null;
  }
  const g = globalThis;
  if (typeof g.__bnScreenGroup === 'string' && g.__bnScreenGroup.length > 0) {
    return g.__bnScreenGroup;
  }
  if (registeredGroups.size === 0) return null;
  const webGroup = queryGroupOnWeb() ?? savedGroupOnWeb();
  if (webGroup && registeredGroups.has(webGroup)) return webGroup;
  return registeredDefaultGroup ?? registeredGroups.keys().next().value ?? null;
}

/** The declared screen group names from `createRouter(...)`, frozen (`[]` when none). */
export function screenGroups() {
  if (registeredGroupNamesCache) return registeredGroupNamesCache;
  return Object.freeze([]);
}

/**
 * Persist the active screen group synchronously for subsequent frame-0 cold launches AND notify
 * active screen subscribers to re-render immediately into the new group's default screen.
 * Pass `null` or `''` to reset to `defaultGroup`.
 */
export function setScreenGroup(name) {
  const normalized = name === '' || name === null || name === undefined ? null : name;
  if (registeredGroups.size === 0) {
    throw new RangeError('setScreenGroup(): no screen groups are declared');
  }
  if (normalized !== null && (typeof normalized !== 'string' || !registeredGroups.has(normalized))) {
    const known = Array.from(registeredGroups.keys()).join(', ');
    throw new RangeError(`setScreenGroup(${JSON.stringify(name)}): not one of the declared groups (${known})`);
  }

  const saveOnHost = globalThis.__bnSetScreenGroup;
  if (typeof saveOnHost === 'function') {
    saveOnHost(normalized ?? '');
  } else {
    try {
      if (normalized === null) globalThis.localStorage?.removeItem(WEB_GROUP_KEY);
      else globalThis.localStorage?.setItem(WEB_GROUP_KEY, normalized);
    } catch {
      // Storage blocked: runtime transition still applies for this session.
    }
  }

  const nextGroup = normalized ?? registeredDefaultGroup ?? registeredGroups.keys().next().value ?? null;
  runtimeGroupOverride = nextGroup;
  resolved = undefined;
  for (const listener of Array.from(groupListeners)) {
    listener(nextGroup);
  }
}

/**
 * Framework-agnostic active screen resolver used by `createRouter(...)`. Keeps frame-0 adoption deterministic (`viewsCreatedOnAdopt === 0`) and
 * reflects runtime `setScreenGroup(...)` transitions immediately.
 */
export function resolveActiveScreen(normalized) {
  const g = globalThis;
  const {
    entryMap,
    groupMap,
    defaultGroup,
    defaultName,
    notFoundComponent,
    screenManifestEntries,
    groupManifestEntries,
  } = normalized;

  // 1. After runtime `setScreenGroup(...)` transition (never during bake preview):
  if (!isBakePreview() && runtimeGroupOverride !== undefined) {
    const activeGroup = runtimeGroupOverride ?? defaultGroup;
    if (activeGroup && Object.prototype.hasOwnProperty.call(groupMap, activeGroup)) {
      const target = groupMap[activeGroup].defaultScreen;
      return { kind: 'screen', screen: target, group: activeGroup, allowParams: false, pathParams: {} };
    }
  }

  // 2. Native host pre-resolved screen (`globalThis.__bnScreen` injected by bake-core):
  if (typeof g.__bnScreen === 'string' && g.__bnScreen.length > 0) {
    const activeGroup =
      typeof g.__bnScreenGroup === 'string' && g.__bnScreenGroup.length > 0
        ? g.__bnScreenGroup
        : (entryMap[g.__bnScreen]?.group ?? defaultGroup);
    if (g.__bnScreen === NOT_FOUND_SCREEN) {
      return notFoundComponent
        ? { kind: 'notFound', screen: NOT_FOUND_SCREEN, group: activeGroup, allowParams: false, pathParams: {} }
        : { kind: 'error', screen: null, group: activeGroup, allowParams: false, pathParams: {} };
    }
    if (Object.prototype.hasOwnProperty.call(entryMap, g.__bnScreen)) {
      return { kind: 'screen', screen: g.__bnScreen, group: activeGroup, allowParams: true, pathParams: {} };
    }
    return notFoundComponent
      ? { kind: 'notFound', screen: NOT_FOUND_SCREEN, group: activeGroup, allowParams: false, pathParams: {} }
      : { kind: 'error', screen: null, group: activeGroup, allowParams: false, pathParams: {} };
  }

  // 3. Web / JS-only resolution (identical to Rust bake-core):
  return resolveScreen(queryScreenOnWeb(), queryGroupOnWeb() ?? savedGroupOnWeb(), {
    screens: screenManifestEntries,
    defaultScreen: defaultName,
    defaultGroup,
    groups: groupManifestEntries,
    hasNotFound: notFoundComponent !== null,
  });
}

/**
 * Build the scoped `route.params` (path `$param` segments) object for a route in `createRouter`.
 * - During bake preview: emits namespaced baked-param sentinel tokens (`params.<key>`).
 * - At runtime with `allowParams = true`: reads `pathParams[k]`, then `globalThis.__bnScreenParams["params." + k]`, else `defaultParams[k]`.
 * - At runtime with `allowParams = false`: returns only `defaultParams`.
 */
export function buildRouteParams(defaultParams, allowParams, pathParams) {
  const out = {};
  if (!defaultParams || typeof defaultParams !== 'object') {
    return Object.freeze(out);
  }
  const keys = Object.keys(defaultParams);
  if (keys.length === 0) return Object.freeze(out);
  if (isBakePreview()) {
    for (const k of keys) {
      const safeFb = String(defaultParams[k]).replace(/[\u001E\u001F]/g, '');
      out[k] = `${BAKED_PARAM_START}params.${k}${BAKED_PARAM_SEP}${safeFb}${BAKED_PARAM_END}`;
    }
    return Object.freeze(out);
  }
  const g = globalThis;
  const nativeParams =
    allowParams && g.__bnScreenParams && typeof g.__bnScreenParams === 'object' ? g.__bnScreenParams : null;
  const pParams = allowParams && pathParams && typeof pathParams === 'object' ? pathParams : null;
  for (const k of keys) {
    const nsKey = `params.${k}`;
    if (pParams && Object.prototype.hasOwnProperty.call(pParams, k) && pParams[k] != null) {
      out[k] = String(pParams[k]);
    } else if (
      nativeParams &&
      Object.prototype.hasOwnProperty.call(nativeParams, nsKey) &&
      nativeParams[nsKey] != null
    ) {
      out[k] = String(nativeParams[nsKey]);
    } else {
      out[k] = String(defaultParams[k]);
    }
  }
  return Object.freeze(out);
}

/**
 * Build the scoped `route.search` (query string parameters) object for a route in `createRouter`.
 * - During bake preview: emits namespaced baked-param sentinel tokens (`search.<key>`).
 * - At runtime with `allowParams = true`: reads `globalThis.__bnScreenParams["search." + k]` (or unprefixed native key),
 *   then web query `?k=...`, else `defaultSearch[k]`.
 * - At runtime with `allowParams = false`: returns only `defaultSearch`.
 */
export function buildRouteSearch(defaultSearch, allowParams) {
  const out = {};
  if (!defaultSearch || typeof defaultSearch !== 'object') {
    return Object.freeze(out);
  }
  const keys = Object.keys(defaultSearch);
  if (keys.length === 0) return Object.freeze(out);
  if (isBakePreview()) {
    for (const k of keys) {
      const safeFb = String(defaultSearch[k]).replace(/[\u001E\u001F]/g, '');
      out[k] = `${BAKED_PARAM_START}search.${k}${BAKED_PARAM_SEP}${safeFb}${BAKED_PARAM_END}`;
    }
    return Object.freeze(out);
  }
  const g = globalThis;
  const nativeParams =
    allowParams && g.__bnScreenParams && typeof g.__bnScreenParams === 'object' ? g.__bnScreenParams : null;
  const webQuery = allowParams ? parseWebQuery() : null;
  for (const k of keys) {
    const nsKey = `search.${k}`;
    if (nativeParams && Object.prototype.hasOwnProperty.call(nativeParams, nsKey) && nativeParams[nsKey] != null) {
      out[k] = String(nativeParams[nsKey]);
    } else if (nativeParams && Object.prototype.hasOwnProperty.call(nativeParams, k) && nativeParams[k] != null) {
      out[k] = String(nativeParams[k]);
    } else if (webQuery && k !== 'screen' && k !== 'group' && Object.prototype.hasOwnProperty.call(webQuery, k)) {
      out[k] = String(webQuery[k]);
    } else {
      out[k] = String(defaultSearch[k]);
    }
  }
  return Object.freeze(out);
}

function activeRegisteredEntry() {
  if (registered.size === 0) return null;
  const active = screen();
  if (active === NOT_FOUND_SCREEN && registeredNotFoundComponent) {
    return { name: NOT_FOUND_SCREEN, component: registeredNotFoundComponent, defaultParams: Object.create(null) };
  }
  return registered.get(active) ?? registered.get(currentDefaultScreen()) ?? null;
}

/**
 * The active launch screen/route path for this root. Synchronous and fixed for the root's first render
 * so bake-time and device-time trees match identically (`viewsCreatedOnAdopt == 0`), and updated
 * when `setScreenGroup(...)` transitions to another group at runtime.
 */
export function screen() {
  if (!isBakePreview() && runtimeGroupOverride !== undefined) {
    const activeGroup = runtimeGroupOverride ?? registeredDefaultGroup;
    const gMeta = activeGroup ? registeredGroups.get(activeGroup) : null;
    if (gMeta) return gMeta.defaultScreen;
  }
  if (resolved !== undefined) return resolved;
  const g = globalThis;
  if (typeof g.__bnScreen === 'string' && g.__bnScreen.length > 0) {
    return (resolved = g.__bnScreen);
  }
  const screenManifest = Object.create(null);
  if (registered.size > 0) {
    for (const [name, entry] of registered.entries()) {
      screenManifest[name] = { group: entry.group ?? null };
    }
  } else {
    for (const name of screens()) {
      screenManifest[name] = { group: null };
    }
  }
  let groupsManifest = null;
  if (registeredGroups.size > 0) {
    groupsManifest = Object.create(null);
    for (const [gName, gMeta] of registeredGroups.entries()) {
      groupsManifest[gName] = { default: gMeta.defaultScreen };
    }
  }
  const res = resolveScreen(queryScreenOnWeb(), queryGroupOnWeb() ?? savedGroupOnWeb(), {
    screens: screenManifest,
    defaultScreen: currentDefaultScreen(),
    defaultGroup: registeredDefaultGroup,
    groups: groupsManifest,
    hasNotFound: registeredNotFoundComponent !== null,
  });
  return (resolved = res.screen ?? currentDefaultScreen());
}

/** The active list of launch screen/route paths from `createRouter(...)` / `registerScreen(...)` / `bake.config.ts`. */
export function screens() {
  if (registeredNamesCache && registeredNamesCache.length > 0) return registeredNamesCache;
  return DECLARED;
}

/**
 * Bind a frame-0 string parameter by key so it is filled before Hermes starts.
 * (In `createRouter(...)`, prefer `route.params.<key>` declared via `$param` or `defaultParams`.)
 */
export function bakedParam(key, fallback) {
  if (typeof key !== 'string' || !PARAM_KEY_RE.test(key)) {
    throw new RangeError(`bakedParam(${JSON.stringify(key)}): key must match ^[A-Za-z0-9_.-]+$`);
  }
  let fb;
  if (fallback !== undefined) {
    fb = fallback == null ? '' : String(fallback);
  } else {
    const entry = activeRegisteredEntry();
    fb =
      entry?.defaultParams && Object.prototype.hasOwnProperty.call(entry.defaultParams, key)
        ? entry.defaultParams[key]
        : '';
  }
  const g = globalThis;
  if (isBakePreview()) {
    const safeFb = fb.replace(/[\u001E\u001F]/g, '');
    return `${BAKED_PARAM_START}${key}${BAKED_PARAM_SEP}${safeFb}${BAKED_PARAM_END}`;
  }
  const nativeParams = g.__bnScreenParams;
  if (nativeParams && typeof nativeParams === 'object' && Object.prototype.hasOwnProperty.call(nativeParams, key)) {
    const v = nativeParams[key];
    if (v !== undefined && v !== null) return String(v);
  }
  const q = parseWebQuery();
  if (q && key !== 'screen' && key !== 'group' && Object.prototype.hasOwnProperty.call(q, key)) {
    return String(q[key]);
  }
  return fb;
}

/** Internal helper invoked by generated `.bake/{native,web}-entry.js` when mounting registered screens. */
export function __resolveRegisteredScreen() {
  const entry = activeRegisteredEntry();
  if (!entry) return null;
  return { name: entry.name, Component: entry.component, defaultParams: entry.defaultParams };
}
globalThis.__bnResolveRegisteredScreen = __resolveRegisteredScreen;

/** Test-only reset for the cached resolution, groups, listeners, and code-registered screens. */
export function __resetScreenForTests() {
  resolved = undefined;
  runtimeGroupOverride = undefined;
  groupListeners.clear();
  registered.clear();
  registeredGroups.clear();
  registeredDefault = null;
  registeredDefaultGroup = null;
  registeredNotFoundComponent = null;
  registeredNamesCache = null;
  registeredGroupNamesCache = null;
  globalThis.__bnRegisteredScreens = null;
}
