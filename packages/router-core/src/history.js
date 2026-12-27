import { subscribeScreenGroup } from '@bake-native/core';
import {
  NOT_FOUND_SCREEN,
  beforeFirstMount,
  buildRouteParams,
  buildRouteSearch,
  normalizeScreensConfig,
  resolveActiveScreen,
  reasonText,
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

const notLoaded = ({ path }, cause) => new Error(`The route "${path}" did not load: ${reasonText(cause)}`, { cause });

export function createRouter(entries, options = {}) {
  const { routes, groups } = tabConfiguration(entries);
  const config = normalizeScreensConfig(routes, options);
  const hidesTabBar = (entry) =>
    groups.get(entry.group ?? null)?.some((item) => item.hideTabBarOn.includes(entry.path)) ?? false;
  let sequence = 0;
  let current;
  // What the screens and the hooks have been told last.
  let shown;
  // The navigation that a loader holds back. When its loaders have been called, it is `open`: calls of the same turn
  // of JavaScript add to it.
  let waiting;
  let turn;
  // How many navigations there were, see `owner`.
  let moves = 0;
  // The loads that run, also for a group that was left: its loader is not called again when the group comes back, so
  // two loaders that choose each other's group end.
  const loads = new Map();
  const reported = new WeakSet();
  // What the first mount waits for. It reports the error of that load.
  let mountWait;
  let unfollow;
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
      current = launch();
      // The first read tells its reader. Nobody has another history yet.
      shown ??= current;
      fill();
    }
    return current;
  }

  // A native host asks before it mounts the app, because it has the baked first screen on the display. The answer
  // follows the history: another group or a navigation before the mount can open a screen that is there.
  beforeFirstMount(() => {
    now();
    // With a wait the history has changed, and its screens have been asked for.
    if (!mountWait) fill();
    followMount();
    return mountWait;
  });

  /** Waits for the empty screen of now. The wait before that is ready, and the mount asks again. */
  function followMount() {
    const entry = visitsOf(now()).find((screen) => loads.has(screen.entry))?.entry;
    const load = loads.get(entry);
    if (load === mountWait?.load) return;
    const before = mountWait;
    waitForMount(load && mountOn(entry, load));
    before?.changed();
  }

  function mountOn({ path }, load) {
    const wait = { load, what: `The route "${path}"`, end: () => waitForMount(undefined) };
    wait.ready = new Promise((resolve, reject) => {
      wait.changed = resolve;
      load.then(
        () => wait === mountWait && followMount(),
        (error) => {
          if (wait !== mountWait) return;
          reported.add(load);
          waitForMount(undefined);
          reject(error);
        },
      );
    });
    return wait;
  }

  function waitForMount(wait) {
    // Without a mounted app nobody else follows the group.
    unfollow?.();
    unfollow = wait && subscribeScreenGroup(followMount);
    mountWait = wait;
  }

  const read = () => now().screens;
  const state = createStateStore(read, () => now().tabs?.selected.id ?? null);

  function publishNow() {
    const same = shown.screens === current.screens;
    shown = current;
    publish?.(same ? [...current.screens] : current.screens);
  }

  function draw() {
    if (shown === current) return;
    publishNow();
    state.notify();
    if (mountWait) followMount();
  }

  /**
   * Makes the visits that `which` finds anew, with `fields`: a page is drawn again only for another visit. No news for
   * the hooks.
   */
  function remake(which, fields) {
    const made = new Map();
    const make = (screen) => {
      if (!which(screen)) return screen;
      if (!made.has(screen)) made.set(screen, { ...screen, ...fields });
      return made.get(screen);
    };
    // Also in the history that waits, which has the same visits under the next one.
    if (waiting) waiting.next = mapVisits(waiting.next, make);
    const next = mapVisits(current, make);
    if (next === current) return;
    const told = shown === current;
    current = next;
    if (told) publishNow();
  }

  function take(held) {
    waiting = undefined;
    current = held.next;
  }

  /**
   * Taken before a loader is called and asked after it, and at each end of a load. A loader is code of the app: it can
   * navigate, choose a group or release a guard. The last navigation owns the history, and what was read before the
   * call is old.
   */
  function owner() {
    const move = moves;
    const group = screenGroupChanges();
    return () => move === moves && group === screenGroupChanges();
  }

  /**
   * The promise of a component that is not there yet. A loader that throws is a load that fails. The one place that calls
   * a loader.
   */
  function loading(entry) {
    if (loads.has(entry)) return loads.get(entry);
    let give;
    let refuse;
    const load = new Promise((resolve, reject) => {
      give = resolve;
      refuse = reject;
    });
    // Before the call: a loader that opens its own route waits for this load too.
    loads.set(entry, load);
    beginTurn();
    const empty = !entry.component;
    let answer;
    try {
      answer = resolveRouteComponent(entry);
    } catch (cause) {
      answer = Promise.reject(cause);
    }
    if (typeof answer?.then !== 'function') {
      loads.delete(entry);
      give();
      // It can be on the display without it, also when the loader has navigated since.
      if (empty && entry.component) refresh(entry);
      return;
    }
    answer.then(
      (component) => {
        loads.delete(entry);
        entry.component = component;
        // Whoever asked for it, an empty screen of this route on the display gets it too.
        refresh(entry);
        give();
      },
      (cause) => refuse(notLoaded(entry, cause)),
    );
    load.catch((error) => {
      const onDisplay = visitsOf(now()).some((screen) => screen.entry === entry);
      // Not before those who wait for it know: a mount that asks in between would find nothing to wait for.
      loads.delete(entry);
      if (onDisplay) fail(load, error);
    });
    return load;
  }

  // An uncaught error, and one for each load, also when a screen and a navigation wait for the same.
  function fail(load, error) {
    if (load === mountWait?.load || reported.has(load)) return;
    reported.add(load);
    throw error;
  }

  /** Loads what the screens on the display still need. They are empty until then. A failed load is asked for again. */
  function fill() {
    const owns = owner();
    for (const { entry } of visitsOf(current)) {
      loading(entry);
      if (regrouped()) return;
      // Another navigation has asked for its own screens.
      if (!owns()) return;
    }
  }

  /** Draws the screens of `entry` again. */
  const refresh = (entry) => remake((screen) => screen.entry === entry, {});

  /** Shows `next` in this call, or once, when the component of every screen that it opens is there. */
  function show(next) {
    // A loader can change `held.next`, so nothing below uses `next` again.
    const held = { next, turn, open: false };
    waiting = held;
    moves++;
    const owns = owner();
    const there = new Set(visitsOf(current).map(({ key }) => key));
    const needed = new Set();
    for (const { key, entry } of visitsOf(next)) {
      const load = there.has(key) ? undefined : loading(entry);
      if (!owns()) return;
      if (load) needed.add(load);
    }
    // At once, or an empty screen asks again now, and does not wait for the new one.
    if (!needed.size) take(held);
    fill();
    if (!needed.size) return draw();
    held.open = true;
    const all = Array.from(needed, (load) =>
      load.catch((error) => {
        if (!owns()) return;
        moves++;
        waiting = undefined;
        fail(load, error);
      }),
    );
    Promise.all(all).then(() => {
      if (!owns()) return;
      take(held);
      draw();
    });
  }

  /** Before a loader is called: what one does after an `await` is a later turn, so its end has to be queued first. */
  function beginTurn() {
    if (turn) return;
    turn = {};
    Promise.resolve().then(() => (turn = undefined));
  }

  /**
   * The one way of a navigation to another history. Calls of the same turn build on each other and are shown together.
   * A later one starts from what is on the screen, so it drops what else waits.
   */
  function change(edit) {
    beginTurn();
    now();
    const base = waiting?.open && waiting.turn === turn ? waiting.next : current;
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
    const unsubscribe = subscribeScreenGroup(changeGroup);
    const before = shown;
    shown = now();
    publish = setScreens;
    setScreens(shown.screens);
    if (before && before !== shown) state.notify();
    return () => {
      unsubscribe();
      publish = undefined;
    };
  }

  function navigate(type, path, { params, search, transition } = {}) {
    const entry = config.entryMap[path];
    if (!entry) throw new RangeError(`Unknown route "${path}"`);
    // Before the history is read: a getter of the app runs here.
    const screen = visit(
      String(sequence++),
      entry,
      Object.freeze({ ...params }),
      Object.freeze({ ...entry.defaultSearch, ...search }),
      transition,
      hidesTabBar(entry),
    );
    change((history) => {
      const { group, tabs, screens } = history;
      if (entry.group && entry.group !== group) throw new RangeError(`Inactive screen group "${entry.group}"`);
      if (tabs) validateTab(tabs, path);
      for (const name of Object.keys(entry.defaultParams)) {
        if (typeof screen.route.params[name] !== 'string')
          throw new TypeError(`Missing string parameter "${name}" for ${path}`);
      }
      if (!tabs && groups.has(group) && screens[0].entry.path === NOT_FOUND_SCREEN) return open(group, screen);
      return reduce(history, { type, screen });
    });
  }

  // The visit itself holds its guards, so they go with it, whichever way it leaves the history.
  const findVisit = (key) => visitsOf(now()).find((screen) => screen.key === key);
  function setGuards(key, change) {
    const visit = findVisit(key);
    if (!visit) return;
    const before = visit.guards ?? [];
    const guards = change(before);
    // Ended before.
    if (guards.length === before.length) return;
    remake((screen) => screen.key === key, { guards, preventDismiss: guards.length > 0 });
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
    layout: () => (now().tabs ? tabLayout(now().tabs) : null),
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
