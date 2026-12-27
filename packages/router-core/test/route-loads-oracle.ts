// The model and the driver of route-loads.oracle.test.ts.
import { route, setScreenGroup } from '@bake-native/core';
import { createFirstMount } from '../../core/src/first-mount.js';
import { createRouter, group, tab, tabs } from '../src/history.js';

export type Group = 'member' | 'guest';
/**
 * What the loader of a route does. It is code of the app, so the first time that it is called it can do more:
 * - with a component that comes later: `leaves` chooses the other group, each time that it is called, `goes` resets to
 *   the first route, `ends` ends the root that waits and `starts` starts it again.
 * - with its component at once: `opens` pushes the second route, which can be its own, `frees` ends all guards, and
 *   `starts at once` starts the root that waits again.
 * `opens later` pushes the second route after one `await`, and `opens b later` the third. Their component comes later.
 * `mends, opens` and `mends, opens later` throw the first time, and do that when they are called again.
 * `mends` throws and `wavers` is slow the first time, and both have their component at once after that.
 */
export type Loader =
  | 'there'
  | 'at once'
  | 'slow'
  | 'throws'
  | 'leaves'
  | 'goes'
  | 'ends'
  | 'starts'
  | 'starts at once'
  | 'opens'
  | 'opens later'
  | 'opens b later'
  | 'mends, opens'
  | 'mends, opens later'
  | 'frees'
  | 'mends'
  | 'wavers';
/** The number of a route is 0 to 2 in the group of now. 3 is a route of the other group, and 4 is none. */
export type Call =
  | ['push' | 'replace' | 'reset', number]
  | ['back']
  | ['to the top']
  | ['tab', number]
  | ['group', Group]
  /** The load of a route in this group ends: with its component, or with an error. */
  | ['answers', number, boolean];
/** What a guard does when it is asked: it counts. One also ends the other guards, one also goes back itself. */
export type Guard = 'counts' | 'ends the others' | 'goes back';
/** What the part behind the `await` does next: it starts code that makes a call later, and then makes a call itself. */
export type More = { later?: [awaits: 1 | 2, Call]; next: Call };
export type Event =
  /** The app makes one call, and the other after so many `await`s of a promise that is there. */
  | ['goes on', Call, 1 | 2, Call, More?]
  /** All loads of the group that was left end. */
  | ['late', boolean]
  | ['swipe']
  /** The host reports a screen that the app has closed already. That is no step back. */
  | ['closed again']
  /** Sets this guard and a second one that counts, or takes all guards of the screen away. */
  | ['guard', Guard]
  /** The router component goes away, or comes back. */
  | ['link']
  | ['another root']
  | ['start again'];
/** One turn of JavaScript: calls that the app makes together, or one event. */
export type Turn = Call[] | Event;
/** `loaders` has the first route, a and b of the member group, and then those of the guest group. */
export type Plan = { native: boolean; tabbed: boolean; begins: Group; loaders: Loader[]; turns: Turn[] };

/** One visit. `id` is the order in which the visits were seen after a call or a turn, and -1 for one that never was. */
export type Visit = { path: string; id: number; empty: boolean; guarded: boolean };
export type Shown = { tab: number; stacks: Visit[][] };
/** `undecided`, only of the model: routes that were answered in this turn before code went on, so they may be empty or not. */
export type CallSeen = { refused: boolean; shown: Shown; asked: string[]; undecided?: string[] };
export type Seen = {
  /** The router threw what it never may. Nothing after it was seen. */
  broken?: string;
  /**
   * After each call of the turn, also one that goes on after an `await`, before anything else can run. `asked` are the
   * loaders that were called in it, sorted.
   */
  calls: CallSeen[];
  shown: Shown;
  /** Every array that the screens were given in this turn, as it was then. */
  published: Visit[][];
  /** Only the model: every stack in front that the rules pass through in this turn, in order. */
  passed: Visit[][];
  /** The last array that the screens were given. Null without a router component. */
  drawn: Visit[] | null;
  /** The visits without a guard that were made anew, so that their page is drawn again, although nothing changed. */
  redrawn: string[];
  /** The groups of all screens that were drawn in this turn, each beside the group that was active then. */
  groups: [drawn: string, active: string][];
  /** All loaders that were called in this turn, sorted. */
  asked: string[];
  /** The routes that uncaught errors name, sorted: no rule says which of two comes first. */
  errors: string[];
  mounts: number[];
  prevented: number;
  /**
   * Only the model: an empty screen fails in the turn in which another one takes its place, or two loads of the last
   * navigation fail in one turn. No rule says which comes first, so each of `errors` can also find that nobody waits
   * any more, but one is reported. With `mount` the app may be mounted or not, and nothing after it is compared.
   */
  either?: { errors: string[]; mount: boolean };
  /** Only the model: what happened, for the check that the histories reach it. */
  notes: string[];
};

export const isCalls = (turn: Turn): turn is Call[] => Array.isArray(turn[0]) || turn.length === 0;
const other = (name: Group): Group => (name === 'member' ? 'guest' : 'member');
const pathOf = (name: Group, at: number) =>
  at === 4 ? '/nowhere' : `/${at === 3 ? other(name) : name}${['', '-a', '-b', ''][at]}`;
export const groupOf = (path: string) => path.slice(1).split('-')[0];

function loaderOf({ loaders }: Plan, path: string): Loader {
  const name = groupOf(path);
  const own = name === 'member' ? loaders.slice(0, 3) : loaders.slice(3);
  return own[['', '-a', '-b'].indexOf(path.slice(1 + name.length))];
}
/** The route that a loader opens after an `await`. */
const opensLater = (deed: Loader | null) => (deed === 'opens later' ? 1 : deed === 'opens b later' ? 2 : undefined);
/** How the call number `times` of a loader answers. */
function answerOf(loader: Loader, times: number): 'at once' | 'throws' | 'later' {
  if (loader === 'throws' || (loader.startsWith('mends') && times === 0)) return 'throws';
  if (
    ['at once', 'opens', 'frees', 'mends', 'mends, opens', 'starts at once'].includes(loader) ||
    (loader === 'wavers' && times > 0)
  )
    return 'at once';
  return 'later';
}

/** What the call number `times` of a loader does before it answers. */
function deedOf(loader: Loader, times: number): Loader | null {
  if (loader === 'leaves') return loader;
  if (!loader.startsWith('mends')) return times === 0 ? loader : null;
  return times === 1 ? (loader.split(', ')[1] as Loader) : null;
}

type Screen = { path: string; guards: Guard[] };
type View = { tab: number; stacks: Map<number, Screen[]> };
type Load = {
  path: string;
  how: 'at once' | 'throws' | 'later';
  ended?: boolean;
  thrown?: boolean;
  reported?: boolean;
};

/** What the rules say for each turn. */
export function expected(plan: Plan): Seen[] {
  const { native, tabbed, begins, turns } = plan;
  const there = new Set(
    plan.loaders.flatMap((loader, at) => (loader === 'there' ? [pathOf(at < 3 ? 'member' : 'guest', at % 3)] : [])),
  );
  const called = new Map<string, number>();
  let active: Group;
  let changes = 0;
  let navigations = 0;
  let turnNow = 0;
  let turnRuns = false;
  /** How many loaders are being called. What they do is later than the navigation that called them. */
  let inLoader = 0;
  /** The loads that run, also of a group that was left. */
  let running: Load[] = [];
  /**
   * What goes on after an `await`, in the order of JavaScript, before anybody hears of a load. The first navigation of a
   * turn puts the end of the turn behind what waits there. So parts that wait already are in the same turn, and what
   * comes behind the end is in a later one.
   */
  const jobs: { awaits: number; run: () => void }[] = [];
  /** The piece of code that runs: the calls of a turn, or what goes on after an `await`. */
  let part = 0;
  /** The loads that ended in this turn. Everybody hears of them when its calls are over. */
  let ended: { load: Load; well: boolean }[] = [];
  let view: View;
  /** The last navigation, while it waits. Calls of the same turn add to it. */
  let last: { view: View; turn: number; part: number; late: Load[] } | null = null;
  let router: 'waits' | 'mounted' | 'failed' | 'lost' = native ? 'waits' : 'mounted';
  let mountNeeds: Load | undefined;
  /** How often the root was started. */
  let starts = 0;
  let linked = false;
  let errors: string[] = [];
  let asked: string[] = [];
  let calls: Seen['calls'] = [];
  let notes: string[] = [];
  let passed: { screen: Screen; empty: boolean; guarded: boolean }[][] = [];
  let prevented = 0;
  const mounts = [0, 0];
  const guarded = new Set<Screen>();
  const ids = new Map<Screen, number>();

  const all = (v: View) => [...v.stacks.values()].flat();
  const front = (v: View) => v.stacks.get(v.tab)!;
  const added = (v: View) => all(v).filter((screen) => !all(view).includes(screen));
  const complete = (v: View) => added(v).every(({ path }) => there.has(path));
  const withFront = (v: View, stack: Screen[]): View => ({ ...v, stacks: new Map(v.stacks).set(v.tab, stack) });
  const newScreen = (path: string): Screen => ({ path, guards: [] });
  const onDisplay = (path: string) => all(view).some((screen) => screen.path === path);
  const waitedFor = (path: string) =>
    !!last && !last.late.some((load) => load.path === path) && added(last.view).some((screen) => screen.path === path);
  const runs = (path: string) => running.some((load) => load.path === path);
  const flags = (screen: Screen) => ({ empty: !there.has(screen.path), guarded: screen.guards.length > 0 });
  const pass = () => void passed.push(front(view).map((screen) => ({ screen, ...flags(screen) })));

  function beginTurn() {
    if (turnRuns) return;
    turnRuns = true;
    turnNow++;
    jobs.push({ awaits: 1, run: () => (turnRuns = false) });
  }
  function goesOn(awaits: number, c: Call, more?: More) {
    jobs.push({
      awaits,
      run() {
        part++;
        if (last) notes.push('code goes on while a navigation waits');
        const from = calls.length;
        made(c);
        if (more?.later) goesOn(...more.later);
        if (more) made(more.next);
        const undecided = ended.flatMap(({ load, well }) => (well ? [load.path] : []));
        for (const one of undecided.length ? calls.slice(from) : []) {
          one.undecided = undecided;
          if (one.shown.stacks.flat().some((v) => undecided.includes(v.path)))
            notes.push('a flag that is not compared');
        }
      },
    });
  }

  /** Calls the loader of a route that is not there. */
  function ask(path: string) {
    if (there.has(path) || runs(path)) return;
    beginTurn();
    const loader = loaderOf(plan, path);
    const times = called.get(path) ?? 0;
    called.set(path, times + 1);
    asked.push(path);
    if (times === 0 && loader === 'opens' && path === pathOf(active, 1)) notes.push('opens its own route');
    if (inLoader && (loader === 'goes' || loader === 'opens')) notes.push('a loader opens what opens another');
    const load: Load = { path, how: answerOf(loader, times) };
    running.push(load);
    inLoader++;
    const deed = deedOf(loader, times);
    if (deed) act(deed);
    if (deed && times) notes.push('a loader acts when it is called again');
    inLoader--;
    if (load.how === 'at once') {
      if (times && all(view).some((screen) => screen.path === path)) notes.push('filled at once');
      running = running.filter((other) => other !== load);
      there.add(path);
      pass();
      // Its own loader has opened it, so the navigation waits for this load.
      const opened = last;
      if (last && complete(last.view))
        jobs.push({ awaits: 3, run: () => void (last === opened && !ended.length && settle()) });
      // A mount that waits for this load goes on two steps later.
      if (router === 'waits') jobs.push({ awaits: 2, run: mount });
    }
    // Everybody hears of it two steps later: one that goes on after one `await` comes before.
    if (load.how === 'throws' && running.includes(load))
      jobs.push({
        awaits: 1,
        run() {
          load.thrown = true;
          jobs.push({ awaits: 1, run: heard });
        },
      });
    const heard = () => {
      // Which of two comes first matters only for a load that somebody waits for.
      const together = ended.length && (onDisplay(path) || waitedFor(path));
      if (together) ended.push({ load, well: false });
      else hear({ load, well: false }, true);
    };
  }
  function act(loader: Loader) {
    if (loader === 'opens') call(['push', 1]);
    const opens = opensLater(loader);
    if (opens) goesOn(1, ['push', opens]);
    if (loader === 'goes') call(['reset', 0]);
    if (loader === 'leaves') choose(other(active));
    if (loader === 'frees') {
      if (last && all(view).some((screen) => screen.guards.length)) notes.push('frees while a navigation waits');
      for (const screen of guarded) {
        if (screen.guards.length && !all(view).includes(screen)) notes.push('ends the guard of a screen that is gone');
        screen.guards = [];
      }
      pass();
    }
    if (!native || router === 'mounted' || router === 'lost') return;
    if (loader === 'ends') {
      router = 'lost';
      notes.push('a loader ends the root');
    }
    if (loader === 'starts' || loader === 'starts at once') {
      notes.push('a loader starts the root');
      startAgain();
    }
  }
  function choose(name: Group) {
    if (ended.some(({ well }) => well)) notes.push('an answer and a group in one turn');
    if (inLoader && changes && runs(pathOf(name, 0))) notes.push('two loaders choose each other');
    active = name;
    changes++;
    const [start, waited] = [starts, router === 'waits'];
    last = null;
    view = { tab: 0, stacks: new Map([[0, [newScreen(pathOf(name, 0))]]]) };
    pass();
    fill();
    // One that a loader has started since, and that did not wait before, waits for the load of that loader.
    if (waited || start === starts) mountSoon();
  }
  function startAgain() {
    router = 'waits';
    starts++;
    fill();
    mountNeeds = needs();
    mount();
  }
  const needs = () => all(view).flatMap(({ path }) => running.find((load) => load.path === path) ?? [])[0];
  /** A mount that waits asks again after one step when it needs another load than before. */
  function mountSoon() {
    if (router === 'waits' && needs() !== mountNeeds) jobs.push({ awaits: 1, run: mount });
    mountNeeds = needs();
  }
  function mount() {
    if (router !== 'waits' || !all(view).every(({ path }) => there.has(path))) return;
    beginTurn();
    [router, linked] = ['mounted', true];
    mounts[0]++;
  }
  /** The empty screens on the display ask for what they need. */
  function fill() {
    const before = [changes, navigations];
    for (const { path } of all(view)) {
      // Also when it is there.
      if (!runs(path)) beginTurn();
      ask(path);
      // A loader did something later, which has asked for its own screens.
      if (before[0] !== changes || before[1] !== navigations) return;
    }
  }
  /** What a navigation starts from. */
  const base = () => (last && !inLoader && last.turn === turnNow ? last.view : view);
  function navigate(edit: (v: View) => View) {
    beginTurn();
    const from = base();
    if (last && from === view && !inLoader && part !== last.part) notes.push('what goes on takes the place');
    if (from !== view && part !== last!.part) notes.push('what goes on joins the navigation that waits');
    const next = edit(from);
    // Nothing to do for calls that change nothing, but the app has asked to stay here, so nothing else may come.
    if (next === from && from !== view) return;
    const mine = { view: next, turn: turnNow, part, late: [] as Load[] };
    last = mine;
    navigations++;
    for (const { path } of added(next)) {
      ask(path);
      if (last !== mine) return;
    }
    if (complete(next)) shows();
    fill();
    // One that asks for a load that has just thrown hears of it one step after the others.
    mine.late = running.filter((load) => load.thrown && added(next).some(({ path }) => path === load.path));
    for (const load of mine.late)
      jobs.push({
        awaits: 1,
        run() {
          if (last !== mine) return void notes.push('replaced before it hears');
          report(load);
          last = null;
        },
      });
  }
  function shows() {
    view = last!.view;
    last = null;
    pass();
    mountSoon();
  }
  function report(load: Load) {
    if (!load.reported) errors.push(load.path);
    load.reported = true;
  }
  const settle = () => void (last && complete(last.view) && shows());
  /** With `soon` the turn goes on, and the first mount says it one step later. */
  function hear({ load, well }: (typeof ended)[number], soon = false) {
    const { path } = load;
    running = running.filter((other) => other !== load);
    const [empty, waits] = [onDisplay(path), waitedFor(path)];
    if (!empty && !waits) notes.push(well ? 'in vain' : 'fails in silence');
    if (well) {
      there.add(path);
      return pass();
    }
    const mountSays = soon && empty && router === 'waits';
    const start = starts;
    if (mountSays)
      jobs.push({
        awaits: 1,
        run: () => void (start === starts && router !== 'lost' ? report(load) : notes.push('replaced before it hears')),
      });
    else if (empty || waits) report(load);
    if (waits) last = null;
    if (empty && router === 'waits') router = 'failed';
  }

  function end(load: Load, well: boolean) {
    if (load.how !== 'later' || load.ended) return;
    load.ended = true;
    ended.push({ load, well });
  }

  const toTop = (v: View) => (front(v).length > 1 ? withFront(v, front(v).slice(0, 1)) : v);
  const oneBack = (v: View) => (front(v).length > 1 ? withFront(v, front(v).slice(0, -1)) : v);
  /** False when the router refuses the call. */
  function call(c: Call): boolean {
    if (c[0] === 'answers') {
      const load = running.find(({ path }) => path === pathOf(active, c[1]));
      if (load) end(load, c[2]);
    } else if (c[0] === 'group') choose(c[1]);
    else if (c[0] === 'to the top') navigate(toTop);
    else if (c[0] === 'back') navigate(oneBack);
    else if (c[0] === 'tab') {
      if (!tabbed) return (beginTurn(), false);
      const to = c[1];
      navigate((v) => {
        if (v.tab === to) return toTop(v);
        const stacks = v.stacks.has(to) ? v.stacks : new Map(v.stacks).set(to, [newScreen(pathOf(active, to * 2))]);
        return { tab: to, stacks };
      });
    } else {
      const [type, at] = c;
      if (at > 2) {
        notes.push(at === 3 ? 'a route of the other group' : 'no route');
        // The history was read to refuse it.
        if (at === 3) beginTurn();
        return false;
      }
      // A route of another tab.
      if (tabbed) {
        beginTurn();
        if ((at === 2 ? 1 : 0) !== base().tab) return false;
      }
      const screen = newScreen(pathOf(active, at));
      navigate((v) => {
        const kept = type === 'push' ? front(v) : type === 'replace' ? front(v).slice(0, -1) : [];
        return withFront(v, [...kept, screen]);
      });
    }
    return true;
  }
  function event(e: Event) {
    const top = front(view).at(-1)!;
    if (e[0] === 'guard') {
      top.guards = top.guards.length ? [] : [e[1], 'counts'];
      guarded.add(top);
      pass();
    }
    if (e[0] === 'goes on') {
      made(e[1]);
      goesOn(e[2], e[3], e[4]);
    }
    if (e[0] === 'late') for (const load of running) if (groupOf(load.path) !== active) end(load, e[1]);
    if (e[0] === 'closed again' && last) notes.push('closed again while a navigation waits');
    if (e[0] === 'swipe' && front(view).length > 1) {
      if (!top.guards.length) navigate(oneBack);
      else {
        const [first] = top.guards;
        notes.push(`a guard that ${first}`);
        prevented += first === 'counts' ? top.guards.length : 1;
        if (first === 'ends the others') top.guards = [first];
        if (first === 'goes back') navigate(oneBack);
      }
    }
    if (e[0] === 'link' && router === 'mounted') linked = !linked;
    if (e[0] === 'another root' && native) {
      if (router === 'waits' || router === 'failed') router = 'lost';
      mounts[1]++;
    }
    if (e[0] === 'start again' && native && router === 'mounted') notes.push('started after the mount');
    if (e[0] === 'start again' && (router === 'waits' || router === 'failed')) startAgain();
  }

  const visitOf = (screen: Screen): Visit => ({ path: screen.path, id: ids.get(screen) ?? -1, ...flags(screen) });
  function shown(): Shown {
    for (const screen of all(view)) if (!ids.has(screen)) ids.set(screen, ids.size);
    return { tab: view.tab, stacks: [...view.stacks.values()].map((stack) => stack.map(visitOf)) };
  }
  /** A call, and what the app can see right after it. */
  function made(c: Call) {
    const before = asked.length;
    const refused = !call(c);
    calls.push({ refused, shown: shown(), asked: asked.slice(before).sort() });
  }
  function turn(run: () => void): Seen {
    [errors, asked, calls, notes, passed] = [[], [], [], [], []];
    prevented = 0;
    part++;
    if (view) pass();
    run();
    for (let job; (job = jobs.shift());) {
      if (--job.awaits) jobs.push(job);
      else job.run();
    }
    // No rule says which comes first when a screen gets its component and a navigation opens in one turn.
    const filled = new Set(ended.flatMap(({ load, well }) => (well ? [load.path] : [])));
    passed.push(
      front(view).map((screen) => {
        const { empty, guarded } = flags(screen);
        return { screen, empty: empty && !filled.has(screen.path), guarded };
      }),
    );
    settle();
    const before = [all(view), last ? added(last.view) : []];
    const wasWaiting = router === 'waits';
    for (const one of ended) {
      hear(one);
      settle();
    }
    const failed = new Set(ended.flatMap(({ load, well }) => (well ? [] : [load.path])));
    const [empty, needed] = before.map(
      (screens) => new Set(screens.map(({ path }) => path).filter((p) => failed.has(p))),
    );
    const gone = before[0].some((screen) => empty.has(screen.path) && !all(view).includes(screen));
    const either =
      gone || needed.size > 1 ? { errors: [...new Set([...empty, ...needed])], mount: gone && wasWaiting } : undefined;
    ended = [];
    mount();
    const now = shown();
    return {
      calls,
      shown: now,
      published: [],
      passed: passed.map((stack) => stack.map(({ screen, ...was }) => ({ ...visitOf(screen), ...was }))),
      drawn: linked ? front(view).map(visitOf) : null,
      redrawn: [],
      groups: [],
      asked: asked.sort(),
      errors: errors.sort(),
      mounts: [...mounts],
      prevented,
      either,
      notes,
    };
  }
  const begin = turn(() => {
    choose(begins);
    linked = !native;
    if (native) mount();
  });
  const owed = [begin];
  for (const t of turns) {
    const next = turn(() => (isCalls(t) ? t.forEach(made) : event(t)));
    owed.push(next);
    if (next.either?.mount) break;
  }
  return owed;
}

const reasons = {
  member: [new Error('offline'), undefined, 'offline'],
  guest: [Symbol('offline'), Object.create(null), { message: Symbol('offline') }],
};
const macrotask = () => new Promise((done) => setImmediate(done));

/** Runs the plan on the router and the first mount, and gives what was seen in each turn. */
export async function run(plan: Plan, observe: (seen: Seen) => void) {
  const { native, tabbed, begins, turns } = plan;
  let active: Group = begins;
  let loads: { path: string; end(well: boolean): void }[] = [];
  const called = new Map<string, number>();
  let asked: string[] = [];
  let calls: Seen['calls'] = [];
  const choose = (name: Group) => {
    active = name;
    setScreenGroup(name);
  };
  const Page = () => null;
  function entry(name: Group, at: number) {
    const path = pathOf(name, at) as `/${string}`;
    const loader = loaderOf(plan, path);
    if (loader === 'there') return route(path, { component: Page });
    const lazy = () => {
      const times = called.get(path) ?? 0;
      called.set(path, times + 1);
      asked.push(path);
      const how = answerOf(loader, times);
      const load = { path, end: (_: boolean) => {} };
      const answer = new Promise<{ default: typeof Page }>((resolve, reject) => {
        load.end = (well) => (well ? resolve({ default: Page }) : reject(reasons[name][at]));
      });
      if (how === 'later') loads.push(load);
      const deed = deedOf(loader, times);
      const opens = opensLater(deed);
      if (opens)
        return (async () => {
          await Promise.resolve();
          made(['push', opens]);
          return answer;
        })();
      if (deed) act(deed, name);
      if (how === 'throws') throw new Error('broken file');
      return how === 'at once' ? { default: Page } : answer;
    };
    return route(path, { lazy });
  }
  function act(loader: Loader, name: Group) {
    if (loader === 'opens') call(['push', 1]);
    if (loader === 'goes') call(['reset', 0]);
    if (loader === 'leaves') choose(other(name));
    if (loader === 'frees') for (const key of releases.keys()) free(key);
    if (loader === 'ends' && native) root.cancel();
    if ((loader === 'starts' || loader === 'starts at once') && native) root.start();
  }
  const groups = (['member', 'guest'] as const).map((name) => {
    const [first, a, b] = [0, 1, 2].map((at) => entry(name, at));
    const bar = (id: string, routes: unknown[]) => tab(id, { title: id, icon: id, routes });
    return group(name, tabbed ? [tabs([bar('one', [first, a]), bar('two', [b])])] : [first, a, b]);
  });

  const failures: string[] = [];
  const listen = (error: unknown) =>
    failures.push(
      /^The route "(\S+)" did not load: (offline|broken file|undefined|Symbol\(offline\)|an error without a text)$/.exec(
        (error as Error)?.message,
      )?.[1] ?? String(error),
    );
  const listeners = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', listen);

  let router: ReturnType<typeof createRouter>;
  type Raw = { key: string; route: { path: string }; entry: { component?: unknown }; preventDismiss?: boolean };
  const ids = new Map<string, number>();
  const visitOf = (v: Raw): Visit => ({
    path: v.route.path,
    id: ids.get(v.key) ?? -1,
    empty: !v.entry.component,
    guarded: v.preventDismiss === true,
  });
  const shown = (): Shown => {
    const screens: Raw[] = router.read();
    const layout = router.layout();
    const stacks: Raw[][] = layout ? layout.stacks.map((stack: { screens: Raw[] }) => stack.screens) : [screens];
    for (const { key } of stacks.flat()) if (!ids.has(key)) ids.set(key, ids.size);
    return { tab: layout?.active === 'two' ? 1 : 0, stacks: stacks.map((stack) => stack.map(visitOf)) };
  };
  // As they were when the screens were given them: a visit is filled in place, but a page is not drawn again for that.
  let published: { raw: Raw; was: Visit }[][] = [];
  let redrawn: string[] = [];
  let drawn: (typeof published)[number] | null = null;
  let drawnGroups: Seen['groups'] = [];
  let disconnect: (() => void) | undefined;
  const connect = () => {
    disconnect = router.connect((screens: Raw[]) => {
      const before = drawn;
      drawn = screens.map((raw) => ({ raw, was: visitOf(raw) }));
      for (const { raw, was } of drawn) {
        const same = before?.find((other) => other.raw.key === raw.key);
        const changed = same?.was.empty !== was.empty || same.was.guarded || was.guarded;
        if (same && same.raw !== raw && !changed) redrawn.push(was.path);
      }
      published.push(drawn);
      for (const { was } of drawn) drawnGroups.push([groupOf(was.path), active]);
    });
  };
  const named = (screens: NonNullable<typeof drawn>) =>
    screens.map(({ raw, was }) => ({ ...was, id: ids.get(raw.key) ?? -1 }));
  const mounts = [0, 0];
  let root: ReturnType<typeof createFirstMount>;
  const releases = new Map<string, (() => void)[]>();
  function free(key: string) {
    releases.get(key)?.forEach((release) => release());
    releases.delete(key);
  }
  let prevented = 0;

  function call(c: Call): boolean {
    try {
      if (c[0] === 'group') choose(c[1]);
      else if (c[0] === 'answers') {
        const at = loads.findIndex((load) => load.path === pathOf(active, c[1]));
        if (at >= 0) loads.splice(at, 1)[0].end(c[2]);
      } else if (c[0] === 'back') router.back();
      else if (c[0] === 'to the top') router.popToTop();
      else if (c[0] === 'tab') router.switchTab(['one', 'two'][c[1]]);
      else router[c[0]](pathOf(active, c[1]));
      return true;
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
  }
  /** A call, and what the app can see right after it. */
  function made(c: Call) {
    const before = asked.length;
    const refused = !call(c);
    calls.push({ refused, shown: shown(), asked: asked.slice(before).sort() });
  }
  async function goesOn(awaits: number, c: Call, more?: More) {
    for (let i = awaits; i; i--) await Promise.resolve();
    made(c);
    if (more?.later) goesOn(...more.later).catch(breaks);
    if (more) made(more.next);
  }
  function event(e: Event) {
    if (e[0] === 'goes on') {
      made(e[1]);
      goesOn(e[2], e[3], e[4]).catch(breaks);
      return;
    }
    const top: Raw = router.read().at(-1);
    if (e[0] === 'late') {
      const late = loads.filter((load) => groupOf(load.path) !== active);
      loads = loads.filter((load) => !late.includes(load));
      for (const load of late) load.end(e[1]);
    }
    if (e[0] === 'guard') {
      if (top.preventDismiss) free(top.key);
      else {
        const does = () => {
          prevented++;
          if (e[1] === 'ends the others') second();
          if (e[1] === 'goes back') router.back();
        };
        const first = router.preventDismiss(top.key, does);
        const second = router.preventDismiss(top.key, () => prevented++);
        releases.set(top.key, [first, second]);
      }
    }
    if (e[0] === 'closed again') router.dismiss('gone');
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
    // It takes the place itself.
    if (e[0] === 'another root' && native) createFirstMount(() => mounts[1]++).start();
    // Also after the mount, when it must do nothing.
    if (e[0] === 'start again' && native) root.start();
  }
  async function turn(act: () => void) {
    failures.length = prevented = 0;
    [drawnGroups, published, redrawn, asked, calls] = [[], [], [], [], []];
    act();
    await macrotask();
    await macrotask();
    const now = shown();
    observe({
      calls,
      shown: now,
      published: published.map(named),
      passed: [],
      drawn: drawn && named(drawn),
      redrawn,
      groups: drawnGroups,
      asked: [...asked].sort(),
      errors: [...failures].sort(),
      mounts: [...mounts],
      prevented,
      notes: [],
    });
  }

  let broken = false;
  const breaks = (error: unknown) => {
    if (!broken) observe({ broken: String(error) } as Seen);
    broken = true;
  };
  try {
    router = createRouter(groups);
    root = createFirstMount(() => {
      mounts[0]++;
      connect();
    });
    await turn(() => {
      choose(begins);
      if (native) root.start();
      else connect();
    });
    for (const t of turns) await turn(() => (isCalls(t) ? t.forEach(made) : event(t)));
  } catch (error) {
    breaks(error);
  }
  // The next plan has a router of its own, also after this one broke.
  try {
    root.cancel();
    disconnect?.();
  } catch (error) {
    breaks(error);
  }
  process.off('unhandledRejection', listen);
  for (const listener of listeners) process.on('unhandledRejection', listener);
}
