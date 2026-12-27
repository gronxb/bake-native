import { subscribeScreenGroup } from '@bake-native/core';
import {
  NOT_FOUND_SCREEN,
  beforeFirstMount,
  buildRouteParams,
  buildRouteSearch,
  normalizeScreensConfig,
  resolveActiveScreen,
  resolveRouteComponent,
} from '@bake-native/core/host';
import { createStateStore } from './state.js';
import { reduceStack } from './stack.js';

import { openTabs, selectTab, tabConfiguration, tabLayout, validateTab } from './tabs.js';
export { group, tab, tabs } from './tabs.js';
export { route, setScreenGroup } from '@bake-native/core';

// Only the launch visit reads host parameters. Each push owns its own params and search.
function visit(key, entry, params, search, transition, hideTabBar = false) {
  const { path, group } = entry;
  return {
    key,
    entry,
    route: Object.freeze({ key, path, name: path, group, params, search }),
    template: transition?.template,
    context: transition?.context,
    ...(transition?.replaceAnimation !== undefined ? { replaceAnimation: transition.replaceAnimation } : {}),
    ...(hideTabBar ? { hideTabBar: true } : {}),
  };
}

// What the router shows at one moment: `screens` is the stack in front, `tabs` holds it among the others.
const stacksOf = ({ tabs, screens }) => (tabs ? [...tabs.stacks.values()] : [screens]);

/** `history` with `change(stack, inFront)` for each stack, or itself when that gives the same stacks. */
function mapStacks(history, change) {
  const { tabs, screens } = history;
  if (!tabs) {
    const next = change(screens, true);
    return next === screens ? history : { ...history, screens: next };
  }
  const front = tabs.selected.id;
  const stacks = new Map(Array.from(tabs.stacks, ([id, stack]) => [id, change(stack, id === front)]));
  if (![...stacks].some(([id, stack]) => stack !== tabs.stacks.get(id))) return history;
  return { ...history, tabs: { ...tabs, stacks }, screens: stacks.get(front) };
}

const mapVisits = (history, change) =>
  mapStacks(history, (stack) => {
    const next = stack.map(change);
    return next.some((screen, i) => screen !== stack[i]) ? next : stack;
  });

const notLoaded = ({ path }, cause) =>
  new Error(`The route "${path}" did not load: ${cause?.message ?? cause}`, { cause });

export function createRouter(entries, options = {}) {
  const { routes, groups } = tabConfiguration(entries);
  const config = normalizeScreensConfig(routes, options);
  const hidesTabBar = (entry) =>
    groups.get(entry.group ?? null)?.some((item) => item.hideTabBarOn.includes(entry.path)) ?? false;
  let sequence = 0;
  let current;
  // The history that a loader holds back. While `open`, the same turn of JavaScript can still add to it.
  let waiting;
  // The new group's first screen while a loader holds a group change back. Nothing goes back behind it.
  let ground;
  let publish;
  // Made before the first read, for the native host that mounts the app when it can be drawn.
  let prepared;

  function launch() {
    const active = resolveActiveScreen(config);
    const key = String(sequence++);
    const entry = config.entryMap[active.screen];
    if (!entry) {
      const fallback = { component: config.notFoundComponent, path: NOT_FOUND_SCREEN, group: active.group };
      return open(active.group, visit(key, fallback, Object.freeze({}), Object.freeze({})));
    }
    const params = buildRouteParams(entry.defaultParams, active.allowParams, active.pathParams);
    const search = buildRouteSearch(entry.defaultSearch, active.allowParams);
    return open(active.group, visit(key, entry, params, search, undefined, hidesTabBar(entry)));
  }

  function open(group, initial) {
    const items = groups.get(group);
    return { group, screens: [initial], tabs: items ? openTabs(items, initial) : null };
  }

  function tabRoot(path) {
    const entry = config.entryMap[path];
    const params = buildRouteParams(entry.defaultParams, false);
    const search = buildRouteSearch(entry.defaultSearch, false);
    return visit(String(sequence++), entry, params, search, undefined, hidesTabBar(entry));
  }

  // Before the first read, the app can still choose another group.
  function prepare() {
    if (prepared?.group !== resolveActiveScreen(config).group) prepared = launch();
    return prepared;
  }

  beforeFirstMount(() => {
    for (const { entry } of stacksOf(current ?? prepare()).flat()) {
      const what = `The route "${entry.path}"`;
      const named = (cause) => {
        throw notLoaded(entry, cause);
      };
      let component;
      try {
        component = resolveRouteComponent(entry);
      } catch (cause) {
        named(cause);
      }
      if (typeof component?.then === 'function') return { what, ready: component.catch(named) };
    }
  });

  // The first screen has none before it to keep, so its visit is there at once and empty until its loader answers.
  function now() {
    if (!current) show(prepare());
    return current;
  }
  const read = () => now().screens;
  const state = createStateStore(read, () => now().tabs?.selected.id ?? null);

  function put(next) {
    const same = current.screens === next.screens;
    current = next;
    publish?.(same ? [...next.screens] : next.screens);
  }

  function commit(next) {
    waiting = ground = undefined;
    if (next === current) return;
    put(next);
    state.notify();
  }

  /** Shows `next` in this call, or once, when every component in it is there. */
  function show(next) {
    // These screens stay or come whether they load or not: the user has left every other place.
    const settled = new Set(
      stacksOf(ground ?? current ?? { screens: [] }).flatMap((stack) => stack.map(({ key }) => key)),
    );
    const loads = new Map();
    for (const { key, entry } of stacksOf(next).flat()) {
      let load = loads.get(entry)?.load;
      const needed = !settled.has(key);
      try {
        load ??= resolveRouteComponent(entry);
      } catch (error) {
        if (needed) throw error;
        load = Promise.reject(error);
      }
      if (typeof load?.then === 'function') loads.set(entry, { load, needed: needed || loads.get(entry)?.needed });
    }
    const first = !current;
    current ??= next;
    if (!loads.size) return commit(next);
    // A page is drawn again only for another visit, and the first screen can be drawn without its component.
    const held = { next: mapVisits(next, (screen) => (loads.has(screen.entry) ? { ...screen } : screen)), open: true };
    waiting = held;
    Promise.resolve().then(() => (held.open = false));
    // A load that failed is an uncaught error. After another navigation nobody waits for it.
    const all = Array.from(loads, ([entry, { load, needed }]) =>
      load.catch((cause) => {
        if (waiting !== held) return;
        const error = notLoaded(entry, cause);
        if (!needed || first) return void Promise.reject(error);
        // The navigation is dropped, and a group change that waits below it is not.
        waiting = undefined;
        if (ground) show(ground);
        throw error;
      }),
    );
    Promise.all(all).then(() => waiting === held && commit(held.next));
  }

  /**
   * The one way to another history. Calls of the same turn build on each other and are shown together. A later one
   * starts from what is on the screen, or from the group that is about to open, so it drops what else waits.
   */
  function change(edit) {
    now();
    const start = ground ?? current;
    const base = waiting?.open ? waiting.next : start;
    const next = edit(base);
    if (next !== base || base === start) show(next);
  }

  function changeGroup() {
    ground = launch();
    show(ground);
  }

  const reduce = (history, action) =>
    mapStacks(history, (stack, inFront) => (inFront ? reduceStack(stack, action) : stack));
  const toRoot = (history) => reduce(history, { type: 'pop', count: history.screens.length - 1 });

  function switchTab(id) {
    change((history) => {
      const { tabs } = history;
      // The bar of the group that closes is still there to tap.
      if (ground && !tabs?.items.some((item) => item.id === id)) return history;
      if (!tabs) throw new RangeError('No tabs in the active group');
      if (tabs.selected.id === id) return toRoot(history);
      const next = selectTab(tabs, id, tabRoot);
      return { ...history, tabs: next, screens: next.stacks.get(id) };
    });
  }

  function dismiss(key) {
    // The host can report a screen that the app has closed already. That is no step back.
    if (!findVisit(key)) return;
    const without = (history) => mapStacks(history, (stack) => reduceStack(stack, { type: 'dismiss', key }));
    if (!ground) return change(without);
    // A screen of the group that closes: the host has removed it, and the group change goes on.
    put(without(current));
    state.notify();
  }

  function connect(setScreens) {
    publish = setScreens;
    const unsubscribe = subscribeScreenGroup(changeGroup);
    if (current && resolveActiveScreen(config).group !== current.group) changeGroup();
    else setScreens(read());
    return () => {
      unsubscribe();
      publish = undefined;
    };
  }

  function navigate(type, path, { params, search, transition } = {}) {
    change((history) => {
      const { group, tabs, screens } = history;
      const entry = config.entryMap[path];
      if (!entry) throw new RangeError(`Unknown route "${path}"`);
      if (entry.group && entry.group !== group) throw new RangeError(`Inactive screen group "${entry.group}"`);
      if (tabs) validateTab(tabs, path);
      for (const name of Object.keys(entry.defaultParams)) {
        if (typeof params?.[name] !== 'string') throw new TypeError(`Missing string parameter "${name}" for ${path}`);
      }
      const screen = visit(
        String(sequence++),
        entry,
        Object.freeze({ ...params }),
        Object.freeze({ ...entry.defaultSearch, ...search }),
        transition,
        hidesTabBar(entry),
      );
      if (!tabs && groups.has(group) && screens[0].entry.path === NOT_FOUND_SCREEN) return open(group, screen);
      return reduce(history, { type, screen });
    });
  }

  // The visit itself holds its guards, so they go with it, whichever way it leaves the history.
  const findVisit = (key) =>
    stacksOf(now())
      .flat()
      .find((screen) => screen.key === key);
  function setGuards(key, change) {
    const visit = findVisit(key);
    if (!visit) return;
    const guards = change(visit.guards ?? []);
    const hold = (screen) => (screen.key === key ? { ...screen, guards, preventDismiss: guards.length > 0 } : screen);
    // Also in the history that waits, which has this screen under the next one.
    if (waiting) waiting.next = mapVisits(waiting.next, hold);
    put(mapVisits(current, hold));
  }

  /** Keeps the visit `key` when the user goes back natively, until the returned call. The app's own `pop` still works. */
  function preventDismiss(key, onPrevented) {
    const guard = { onPrevented };
    setGuards(key, (guards) => [...guards, guard]);
    return () => setGuards(key, (guards) => guards.filter((other) => other !== guard));
  }

  function dismissPrevented(key) {
    const guards = () => findVisit(key)?.guards ?? [];
    // One guard can end another, or take the screen away.
    for (const guard of guards()) if (guards().includes(guard)) guard.onPrevented();
  }

  const pop = (count = 1) => change((history) => reduce(history, { type: 'pop', count }));

  return {
    read,
    connect,
    switchTab,
    layout: () => (current?.tabs ? tabLayout(current.tabs) : null),
    subscribe: state.subscribe,
    select: state.select,
    dismiss,
    preventDismiss,
    dismissPrevented,
    push: (path, options) => navigate('push', path, options),
    replace: (path, options) => navigate('replace', path, options),
    reset: (path, options) => navigate('reset', path, options),
    pop,
    popToTop: () => change(toRoot),
    back: () => pop(),
    canGoBack: () => read().length > 1,
  };
}
