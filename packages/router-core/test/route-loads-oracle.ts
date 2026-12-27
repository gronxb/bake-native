// The model and the driver of route-loads.oracle.test.ts.
import { route, setScreenGroup } from '@bake-native/core';
import { createFirstMount } from '../../core/src/first-mount.js';
import { createRouter, group, tab, tabs } from '../src/history.js';

export type Group = 'member' | 'guest';
/**
 * What the loader of a route does. `leaves` and `goes` are slow, and choose the other group or open the first route when
 * they are called first. `opens`, only for a first route, pushes the second one then and gives its component at once.
 */
export type Loader = 'there' | 'at once' | 'slow' | 'throws' | 'leaves' | 'goes' | 'opens';
export type Call =
  | ['push' | 'replace' | 'reset', number]
  | ['back']
  | ['to the top']
  | ['tab', number]
  | ['group', Group];
export type Event =
  /** The load of a route in this group ends: with its component, or with an error. */
  | ['answers', number, boolean]
  /** All loads that began before the last change of the group end. */
  | ['late', boolean]
  | ['swipe']
  | ['guard']
  /** The router component goes away, or comes back. */
  | ['link']
  | ['another root']
  | ['start again'];
/** One turn of JavaScript: calls that the app makes together, or one event. */
export type Turn = Call[] | Event;
/** `loaders` has the first route, a and b of the member group, and then those of the guest group. */
export type Plan = { native: boolean; tabbed: boolean; begins: Group; loaders: Loader[]; turns: Turn[] };

export type Shown = { tab: number; stacks: [path: string, empty: boolean, guarded: boolean][][] };
export type Seen = {
  /** The router threw what it never may. Nothing after it was seen. */
  broken?: string;
  /** After each call, before anything else can run. */
  calls: { refused: boolean; shown: Shown }[];
  shown: Shown;
  /** What the screens were given last. Null without a router component. */
  drawn: Shown | null;
  /** The groups of all screens that were drawn in this turn, each beside the group that was active then. */
  groups: [drawn: string, active: string][];
  /** The routes that uncaught errors name, sorted: no rule says which of two comes first. */
  errors: string[];
  mounts: number[];
  prevented: number;
};

export const isCalls = (turn: Turn): turn is Call[] => Array.isArray(turn[0]) || turn.length === 0;
const other = (name: Group): Group => (name === 'member' ? 'guest' : 'member');
const pathOf = (name: Group, at: number) => `/${name}${['', '-a', '-b'][at]}`;
export const groupOf = (path: string) => path.slice(1).split('-')[0];

type Screen = { path: string; guarded: boolean };
type View = { tab: number; stacks: Map<number, Screen[]> };

/** Two loaders that open each other have no last navigation, so the second one is only slow then. */
function loaderOf({ loaders }: Plan, path: string): Loader {
  const name = groupOf(path);
  const own = name === 'member' ? loaders.slice(0, 3) : loaders.slice(3);
  const loader = own[['', '-a', '-b'].indexOf(path.slice(1 + name.length))];
  return loader === 'goes' && own[0] === 'opens' ? 'slow' : loader;
}

/** What the rules say for each turn. */
export function expected(plan: Plan): Seen[] {
  const { native, tabbed, begins, turns } = plan;
  const there = new Set(
    plan.loaders.flatMap((loader, at) => (loader === 'there' ? [pathOf(at < 3 ? 'member' : 'guest', at % 3)] : [])),
  );
  const calledOnce = new Set<string>();
  let active: Group;
  let changes = 0;
  /** The routes whose load runs, for the group of now. */
  let running: string[] = [];
  let view: View;
  /** The last navigation, while it waits. Calls of the same turn add to it. */
  let last: { view: View; open: boolean } | null = null;
  let router: 'waits' | 'mounted' | 'failed' | 'lost' = native ? 'waits' : 'mounted';
  let linked = false;
  let errors: string[] = [];
  let prevented = 0;
  const mounts = [0, 0];

  const all = (v: View) => [...v.stacks.values()].flat();
  const front = (v: View) => v.stacks.get(v.tab)!;
  const added = (v: View) => all(v).filter((screen) => !all(view).includes(screen));
  const complete = (v: View) => added(v).every(({ path }) => there.has(path));
  const withFront = (v: View, stack: Screen[]): View => ({ ...v, stacks: new Map(v.stacks).set(v.tab, stack) });

  /** Calls the loader of a route that is not there. */
  function ask(path: string) {
    if (there.has(path) || running.includes(path)) return;
    const loader = loaderOf(plan, path);
    const first = !calledOnce.has(path);
    calledOnce.add(path);
    if (first && loader === 'opens') call(['push', 1]);
    if (loader === 'at once' || loader === 'opens') return void there.add(path);
    const before = changes;
    if (first && loader === 'leaves') choose(other(active));
    if (first && loader === 'goes') navigate((v) => withFront(v, [{ path: pathOf(active, 0), guarded: false }]));
    if (before === changes) running.push(path);
  }
  function choose(name: Group) {
    active = name;
    changes++;
    running = [];
    last = null;
    view = { tab: 0, stacks: new Map([[0, [{ path: pathOf(name, 0), guarded: false }]]]) };
    fill();
  }
  /** The empty screens on the display ask for what they need. */
  function fill() {
    const before = changes;
    for (const { path } of all(view)) {
      ask(path);
      if (before !== changes) return;
    }
  }
  function navigate(edit: (v: View) => View) {
    const base = last?.open ? last.view : view;
    const next = edit(base);
    // Nothing to do for calls that change nothing, but the app has asked to stay here, so nothing else may come.
    if (next === base && base !== view) return;
    const mine = { view: next, open: false };
    last = mine;
    for (const { path } of added(next)) {
      ask(path);
      if (last !== mine) return;
    }
    if (complete(next)) shows();
    else mine.open = true;
  }
  function shows() {
    view = last!.view;
    last = null;
    fill();
  }
  function ends(path: string, well: boolean) {
    running = running.filter((other) => other !== path);
    if (well) {
      there.add(path);
      if (last && complete(last.view)) shows();
      return;
    }
    const onDisplay = all(view).some((screen) => screen.path === path);
    const asked = last && added(last.view).some((screen) => screen.path === path);
    if (onDisplay || asked) errors.push(path);
    if (asked) last = null;
    if (onDisplay && router === 'waits') router = 'failed';
  }

  const toTop = (v: View) => (front(v).length > 1 ? withFront(v, front(v).slice(0, 1)) : v);
  /** False when the router refuses the call. */
  function call(c: Call): boolean {
    if (c[0] === 'group') return (choose(c[1]), true);
    if (c[0] === 'to the top') return (navigate(toTop), true);
    if (c[0] === 'back')
      return (navigate((v) => (front(v).length > 1 ? withFront(v, front(v).slice(0, -1)) : v)), true);
    const base = last?.open ? last.view : view;
    if (c[0] === 'tab') {
      if (!tabbed) return false;
      const to = c[1];
      navigate((v) => {
        if (v.tab === to) return toTop(v);
        const stacks = v.stacks.has(to)
          ? v.stacks
          : new Map(v.stacks).set(to, [{ path: pathOf(active, to * 2), guarded: false }]);
        return { tab: to, stacks };
      });
      return true;
    }
    const [type, at] = c;
    // A route of another tab.
    if (tabbed && (at === 2 ? 1 : 0) !== base.tab) return false;
    const screen = { path: pathOf(active, at), guarded: false };
    navigate((v) => {
      const kept = type === 'push' ? front(v) : type === 'replace' ? front(v).slice(0, -1) : [];
      return withFront(v, [...kept, screen]);
    });
    return true;
  }
  function event(e: Event) {
    const top = front(view).at(-1)!;
    if (e[0] === 'answers' && running.includes(pathOf(active, e[1]))) ends(pathOf(active, e[1]), e[2]);
    if (e[0] === 'guard') top.guarded = !top.guarded;
    if (e[0] === 'swipe' && front(view).length > 1) {
      if (top.guarded) prevented++;
      else navigate((v) => withFront(v, front(v).slice(0, -1)));
    }
    if (e[0] === 'link' && router === 'mounted') linked = !linked;
    if (e[0] === 'another root' && native) {
      if (router === 'waits' || router === 'failed') router = 'lost';
      mounts[1]++;
    }
    if (e[0] === 'start again' && (router === 'waits' || router === 'failed')) {
      router = 'waits';
      fill();
    }
  }

  const shown = (): Shown => ({
    tab: view.tab,
    stacks: [...view.stacks.values()].map((stack) =>
      stack.map(({ path, guarded }) => [path, !there.has(path), guarded]),
    ),
  });
  function turn(run: () => Seen['calls']): Seen {
    errors = [];
    prevented = 0;
    const calls = run();
    if (last) last.open = false;
    // A loader that throws has failed when the turn is over.
    for (let next; (next = running.find((path) => loaderOf(plan, path) === 'throws'));) ends(next, false);
    if (router === 'waits' && all(view).every(({ path }) => there.has(path))) {
      router = 'mounted';
      linked = true;
      mounts[0]++;
    }
    return {
      calls,
      shown: shown(),
      drawn: linked ? shown() : null,
      groups: [],
      errors: errors.sort(),
      mounts: [...mounts],
      prevented,
    };
  }
  const begin = turn(() => {
    choose(begins);
    linked = !native;
    return [];
  });
  return [
    begin,
    ...turns.map((t) =>
      turn(() => {
        if (isCalls(t)) return t.map((c) => ({ refused: !call(c), shown: shown() }));
        event(t);
        return [];
      }),
    ),
  ];
}

const macrotask = () => new Promise((done) => setImmediate(done));

/** Runs the plan on the router and the first mount, and gives what was seen in each turn. */
export async function run(plan: Plan, observe: (seen: Seen) => void) {
  const { native, tabbed, begins, turns } = plan;
  let active: Group = begins;
  let changes = 0;
  let loads: { path: string; changes: number; end(well: boolean): void }[] = [];
  const calledOnce = new Set<string>();
  const choose = (name: Group) => {
    active = name;
    changes++;
    setScreenGroup(name);
  };
  const Page = () => null;
  function entry(name: Group, at: number) {
    const path = pathOf(name, at) as `/${string}`;
    const loader = loaderOf(plan, path);
    if (loader === 'there') return route(path, { component: Page });
    const lazy = () => {
      const first = !calledOnce.has(path);
      calledOnce.add(path);
      if (first && loader === 'opens') router.push(pathOf(name, 1));
      if (loader === 'at once' || loader === 'opens') return { default: Page };
      if (loader === 'throws') throw new Error('broken file');
      const load = { path, changes, end: (_: boolean) => {} };
      const answer = new Promise<{ default: typeof Page }>((resolve, reject) => {
        load.end = (well) =>
          well ? resolve({ default: Page }) : reject([new Error('offline'), undefined, 'offline'][at]);
      });
      loads.push(load);
      if (first && loader === 'leaves') choose(other(name));
      if (first && loader === 'goes') router.reset(pathOf(name, 0));
      return answer;
    };
    return route(path, { lazy });
  }
  const groups = (['member', 'guest'] as const).map((name) => {
    const [first, a, b] = [0, 1, 2].map((at) => entry(name, at));
    const bar = (id: string, routes: unknown[]) => tab(id, { title: id, icon: id, routes });
    return group(name, tabbed ? [tabs([bar('one', [first, a]), bar('two', [b])])] : [first, a, b]);
  });

  const failures: string[] = [];
  const listen = (error: unknown) =>
    failures.push(
      /^The route "(\S+)" did not load: (offline|broken file|undefined)$/.exec((error as Error)?.message)?.[1] ??
        String(error),
    );
  const listeners = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', listen);

  let router: ReturnType<typeof createRouter>;
  type Visit = { key: string; route: { path: string }; entry: { component?: unknown }; preventDismiss?: boolean };
  const shown = (): Shown => {
    const screens: Visit[] = router.read();
    const layout = router.layout();
    const stacks: Visit[][] = layout ? layout.stacks.map((stack: { screens: Visit[] }) => stack.screens) : [screens];
    return {
      tab: layout?.active === 'two' ? 1 : 0,
      stacks: stacks.map((stack) =>
        stack.map((v) => [v.route.path, !v.entry.component, v.preventDismiss === true] as [string, boolean, boolean]),
      ),
    };
  };
  let drawn: Shown | null = null;
  let drawnGroups: Seen['groups'] = [];
  let disconnect: (() => void) | undefined;
  const connect = () => {
    disconnect = router.connect(() => {
      drawn = shown();
      for (const [path] of drawn.stacks.flat()) drawnGroups.push([groupOf(path), active]);
    });
  };
  const mounts = [0, 0];
  const root = createFirstMount(() => {
    mounts[0]++;
    connect();
  });
  const releases = new Map<string, () => void>();
  let prevented = 0;

  function call(c: Call): boolean {
    try {
      if (c[0] === 'group') choose(c[1]);
      else if (c[0] === 'back') router.back();
      else if (c[0] === 'to the top') router.popToTop();
      else if (c[0] === 'tab') router.switchTab(['one', 'two'][c[1]]);
      else router[c[0]](pathOf(active, c[1]));
      return false;
    } catch (error) {
      if (error instanceof RangeError) return true;
      throw error;
    }
  }
  function event(e: Event) {
    const top: Visit = router.read().at(-1);
    if (e[0] === 'answers' || e[0] === 'late') {
      const ending = loads.filter((load) =>
        e[0] === 'late' ? load.changes !== changes : load.changes === changes && load.path === pathOf(active, e[1]),
      );
      loads = loads.filter((load) => !ending.includes(load));
      for (const load of ending) load.end(e.at(-1) as boolean);
    }
    if (e[0] === 'guard') {
      const release = releases.get(top.key);
      if (release) {
        releases.delete(top.key);
        release();
      } else
        releases.set(
          top.key,
          router.preventDismiss(top.key, () => prevented++),
        );
    }
    if (e[0] === 'swipe' && router.canGoBack()) {
      if (top.preventDismiss) router.dismissPrevented(top.key);
      else router.dismiss(top.key);
    }
    if (e[0] === 'link' && (!native || root.mounted)) {
      if (disconnect) {
        disconnect();
        disconnect = undefined;
        drawn = null;
      } else connect();
    }
    if (e[0] === 'another root' && native) {
      root.cancel();
      createFirstMount(() => mounts[1]++).start();
    }
    if (e[0] === 'start again' && native && !root.mounted) root.start();
  }
  async function turn(act: () => Seen['calls']) {
    failures.length = prevented = 0;
    drawnGroups = [];
    const calls = act();
    await macrotask();
    await macrotask();
    observe({
      calls,
      shown: shown(),
      drawn,
      groups: drawnGroups,
      errors: [...failures].sort(),
      mounts: [...mounts],
      prevented,
    });
  }

  try {
    router = createRouter(groups);
    await turn(() => {
      choose(begins);
      if (native) root.start();
      else connect();
      return [];
    });
    for (const t of turns)
      await turn(() => {
        if (isCalls(t)) return t.map((c) => ({ refused: call(c), shown: shown() }));
        event(t);
        return [];
      });
  } catch (error) {
    observe({ broken: String(error) } as Seen);
  } finally {
    // The next plan has a router of its own, also after this one broke.
    try {
      root.cancel();
      disconnect?.();
    } catch {}
    process.off('unhandledRejection', listen);
    for (const listener of listeners) process.on('unhandledRejection', listener);
  }
}
