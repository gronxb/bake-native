import { subscribeScreenGroup } from '@bake-native/core';
import {
  NOT_FOUND_SCREEN,
  buildRouteParams,
  buildRouteSearch,
  normalizeScreensConfig,
  resolveActiveScreen,
} from '@bake-native/core/host';
import { createStateStore } from './state.js';
import { reduceStack } from './stack.js';

import { tabConfiguration, tabHistory } from './tabs.js';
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

export function createRouter(entries, options = {}) {
  const { routes, groups } = tabConfiguration(entries);
  const config = normalizeScreensConfig(routes, options);
  const hidesTabBar = (entry) =>
    groups.get(entry.group ?? null)?.some((item) => item.hideTabBarOn.includes(entry.path)) ?? false;
  let tabs;
  let sequence = 0;
  let screens;
  let activeGroup;
  let publish;

  function launch() {
    const current = resolveActiveScreen(config);
    activeGroup = current.group;
    const key = String(sequence++);
    const entry = config.entryMap[current.screen];
    if (!entry) {
      const fallback = { component: config.notFoundComponent, path: NOT_FOUND_SCREEN, group: activeGroup };
      return visit(key, fallback, Object.freeze({}), Object.freeze({}));
    }
    return visit(
      key,
      entry,
      buildRouteParams(entry.defaultParams, current.allowParams, current.pathParams),
      buildRouteSearch(entry.defaultSearch, current.allowParams),
      undefined,
      hidesTabBar(entry),
    );
  }

  function initialize(initial = launch()) {
    const items = groups.get(activeGroup);
    tabs = items
      ? tabHistory(items, initial, (path) => {
          const entry = config.entryMap[path];
          return visit(
            String(sequence++),
            entry,
            buildRouteParams(entry.defaultParams, false),
            buildRouteSearch(entry.defaultSearch, false),
            undefined,
            hidesTabBar(entry),
          );
        })
      : null;
    return tabs?.screens ?? [initial];
  }

  const read = () => (screens ??= initialize());
  const state = createStateStore(read, () => tabs?.active ?? null);
  function commit(next) {
    screens = next;
    if (tabs) tabs.screens = next;
    publish?.(next);
    state.notify();
  }
  function switchTab(id) {
    read();
    if (!tabs) throw new RangeError('No tabs in the active group');
    if (tabs.active === id) return pop(read().length - 1);
    tabs.select(id);
    commit(tabs.screens);
  }
  function dispatch(action) {
    const next = reduceStack(read(), action);
    if (next !== screens) commit(next);
    else if (action.type === 'dismiss' && tabs?.dismissInactive(action.key, reduceStack)) publish?.([...screens]);
  }

  function connect(setScreens) {
    publish = setScreens;
    const relaunch = () => commit(initialize());
    const unsubscribe = subscribeScreenGroup(relaunch);
    if (screens && resolveActiveScreen(config).group !== activeGroup) relaunch();
    else setScreens(read());
    return () => {
      unsubscribe();
      publish = undefined;
    };
  }

  function navigate(type, path, { params, search, transition } = {}) {
    read();
    const entry = config.entryMap[path];
    if (!entry) throw new RangeError(`Unknown route "${path}"`);
    if (entry.group && entry.group !== activeGroup) throw new RangeError(`Inactive screen group "${entry.group}"`);
    tabs?.validate(path);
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
    if (!tabs && groups.has(activeGroup) && screens[0].entry.path === NOT_FOUND_SCREEN) {
      commit(initialize(screen));
    } else dispatch({ type, screen });
  }

  // The visit itself holds its guards, so they go with it, whichever way it leaves the history.
  const stacksNow = () => (read(), tabs ? tabs.layout().stacks.map((stack) => stack.screens) : [screens]);
  const findVisit = (key) =>
    stacksNow()
      .flat()
      .find((screen) => screen.key === key);
  function setGuards(key, change) {
    const visit = findVisit(key);
    if (!visit) return;
    const guards = change(visit.guards ?? []);
    const held = { ...visit, guards, preventDismiss: guards.length > 0 };
    const swap = (list) => (list.includes(visit) ? list.map((screen) => (screen === visit ? held : screen)) : list);
    tabs?.mapStacks(swap);
    screens = tabs ? tabs.screens : swap(screens);
    publish?.([...screens]);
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

  const pop = (count = 1) => dispatch({ type: 'pop', count });

  return {
    read,
    connect,
    switchTab,
    layout: () => tabs?.layout() ?? null,
    subscribe: state.subscribe,
    select: state.select,
    dismiss: (key) => dispatch({ type: 'dismiss', key }),
    preventDismiss,
    dismissPrevented,
    push: (path, options) => navigate('push', path, options),
    replace: (path, options) => navigate('replace', path, options),
    reset: (path, options) => navigate('reset', path, options),
    pop,
    popToTop: () => pop(read().length - 1),
    back: () => pop(),
    canGoBack: () => read().length > 1,
  };
}
