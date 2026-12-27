import { subscribeScreenGroup } from '@bake-native/core';
import {
  NOT_FOUND_SCREEN,
  beforeFirstMount,
  buildRouteParams,
  buildRouteSearch,
  normalizeScreensConfig,
  resolveActiveScreen,
  resolveRouteComponent,
  screenGroupChanges,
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
const visitsOf = ({ tabs, screens }) => (tabs ? [...tabs.stacks.values()].flat() : screens);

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
  // What the screens and the hooks have been told last.
  let shown;
  // The navigation that a loader holds back. While `open`, the same turn of JavaScript can still add to it.
  let waiting;
  // The loads of the current group. Another group starts with none, so that nothing of the old one answers for it.
  let loads;
  const filling = new WeakSet();
  let reported;
  // Asks again what a mount that waits still needs.
  let watch;
  let publish;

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
    return { group, turn: screenGroupChanges(), screens: [initial], tabs: items ? openTabs(items, initial) : null };
  }

  function tabRoot(path) {
    const entry = config.entryMap[path];
    const params = buildRouteParams(entry.defaultParams, false);
    const search = buildRouteSearch(entry.defaultSearch, false);
    return visit(String(sequence++), entry, params, search, undefined, hidesTabBar(entry));
  }

  // Also when the same group was chosen again: its screens start anew.
  const regrouped = () => current.turn !== screenGroupChanges();

  /** The history of now. The first screen of a group has none before it to keep, so it is there at once. */
  function now() {
    while (!current || regrouped()) {
      waiting = undefined;
      loads = new Map();
      current = launch();
      // The first read tells its reader. Nobody has another history yet.
      shown ??= current;
      fill(current);
    }
    return current;
  }

  // A native host asks before it mounts the app, because it has the baked first screen on the display. The answer
  // follows the history: another group or a navigation before the mount can open a screen that is there.
  beforeFirstMount(() => {
    fill(now());
    const empty = () => visitsOf(now()).find(({ entry }) => loads.get(entry))?.entry;
    const first = empty();
    if (!first) return;
    let load;
    const end = () => {
      unsubscribe();
      watch = undefined;
      // The mount does not report it any more.
      if (reported === load) reported = undefined;
      load = undefined;
    };
    let unsubscribe;
    const ready = new Promise((resolve, reject) => {
      watch = () => {
        const entry = empty();
        const next = entry && loads.get(entry);
        if (entry && next === load) return;
        load = reported = next;
        if (!next) return resolve(end());
        next.then(
          () => next === load && watch(),
          (error) => {
            if (next !== load) return;
            load = undefined;
            reject(error);
            end();
          },
        );
      };
      unsubscribe = subscribeScreenGroup(watch);
      watch();
    });
    return { what: `The route "${first.path}"`, ready, end };
  });

  const read = () => now().screens;
  const state = createStateStore(read, () => now().tabs?.selected.id ?? null);

  function publishNow() {
    const same = shown?.screens === current.screens;
    shown = current;
    publish?.(same ? [...current.screens] : current.screens);
  }

  function draw() {
    if (shown === current) return;
    publishNow();
    state.notify();
    watch?.();
  }

  /** The same visits with other fields: no news for the hooks. */
  function put(next) {
    const told = shown === current;
    current = next;
    if (told) publishNow();
  }

  function commit(next) {
    waiting = undefined;
    current = next;
    // First: a loader that answers at once leaves nothing empty.
    fill(next);
    draw();
  }

  /** The promise of a component that is not there yet. A loader that throws is a load that fails. */
  function loading(entry) {
    const own = loads;
    if (own.has(entry)) return own.get(entry);
    // A loader is code of the app: it can navigate, or choose another group.
    own.set(entry, undefined);
    let answer;
    try {
      answer = resolveRouteComponent(entry);
    } catch (cause) {
      answer = Promise.reject(cause);
    }
    own.delete(entry);
    if (typeof answer?.then !== 'function') return;
    const load = answer.then(
      (component) => {
        own.delete(entry);
        if (isLive(own)) entry.component = component;
      },
      (cause) => {
        own.delete(entry);
        throw new Error(`The route "${entry.path}" did not load: ${cause?.message ?? cause}`, { cause });
      },
    );
    own.set(entry, load);
    // Who still waits for it reports it.
    load.catch(() => {});
    return load;
  }

  const isLive = (own) => own === loads && !regrouped();

  // An uncaught error, and one for each load, also when a screen and a navigation wait for the same.
  function fail(load, error) {
    if (reported === load) return;
    reported = load;
    throw error;
  }

  /** Loads what the screens of `history` still need. They are empty until then. A failed load is asked for again. */
  function fill(history) {
    const own = loads;
    for (const { entry } of visitsOf(history)) {
      const before = shown;
      const load = loading(entry);
      if (!isLive(own)) return;
      if (!load) {
        // The loader has navigated, which showed this screen empty.
        if (shown !== before) refresh(entry);
      } else if (!filling.has(load)) {
        filling.add(load);
        load.then(
          () => isLive(own) && refresh(entry),
          (error) => {
            if (isLive(own) && visitsOf(current).some((screen) => screen.entry === entry)) fail(load, error);
          },
        );
      }
    }
  }

  /** Draws the screens of `entry` again. A page is drawn again only for another visit. */
  function refresh(entry) {
    const filled = (screen) => (screen.entry === entry ? { ...screen } : screen);
    if (waiting) waiting.next = mapVisits(waiting.next, filled);
    const next = mapVisits(current, filled);
    if (next !== current) put(next);
  }

  /** Shows `next` in this call, or once, when the component of every screen that it opens is there. */
  function show(next) {
    const held = { next, open: false };
    waiting = held;
    // The last navigation owns the history. One that a loader made is later than this one.
    const owns = () => waiting === held && !regrouped();
    const there = new Set(visitsOf(current).map(({ key }) => key));
    const needed = new Set();
    for (const { key, entry } of visitsOf(next)) {
      const load = there.has(key) ? undefined : loading(entry);
      if (!owns()) return;
      if (load) needed.add(load);
    }
    if (!needed.size) return commit(next);
    held.open = true;
    Promise.resolve().then(() => (held.open = false));
    const all = Array.from(needed, (load) =>
      load.catch((error) => {
        if (!owns()) return;
        waiting = undefined;
        fail(load, error);
      }),
    );
    Promise.all(all).then(() => owns() && commit(held.next));
  }

  /**
   * The one way of a navigation to another history. Calls of the same turn build on each other and are shown together.
   * A later one starts from what is on the screen, so it drops what else waits.
   */
  function change(edit) {
    now();
    const base = waiting?.open ? waiting.next : current;
    const next = edit(base);
    if (next !== base || base === current) show(next);
  }

  // At once: no screen of the group that closes stays while the first one of the new group loads.
  function changeGroup() {
    now();
    draw();
  }

  const reduce = (history, action) =>
    mapStacks(history, (stack, inFront) => (inFront ? reduceStack(stack, action) : stack));
  const toRoot = (history) => reduce(history, { type: 'pop', count: history.screens.length - 1 });

  function switchTab(id) {
    change((history) => {
      const { tabs } = history;
      if (!tabs) throw new RangeError('No tabs in the active group');
      if (tabs.selected.id === id) return toRoot(history);
      const next = selectTab(tabs, id, tabRoot);
      return { ...history, tabs: next, screens: next.stacks.get(id) };
    });
  }

  function dismiss(key) {
    // The host can report a screen that the app has closed already. That is no step back.
    if (findVisit(key))
      change((history) => mapStacks(history, (stack) => reduceStack(stack, { type: 'dismiss', key })));
  }

  function connect(setScreens) {
    publish = setScreens;
    const unsubscribe = subscribeScreenGroup(changeGroup);
    const before = shown;
    shown = now();
    setScreens(shown.screens);
    if (before && before !== shown) state.notify();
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
  const findVisit = (key) => visitsOf(now()).find((screen) => screen.key === key);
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
