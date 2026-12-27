/*
This oracle owns what a router shows while the components of its routes load, and when the first mount of an app goes on.

```ts
const router = createRouter([route('/', { component: Home }), route('/about', { lazy: () => import('./About') })]);
router.push('/about'); // → Home stays until About is there, then both are in the history
router.push('/about'), later router.push('/now'); // → /now is the last navigation, so About changes nothing any more
setScreenGroup('guest'); // → the first screen of that group at once, empty until its component is there
```

Why is a first screen empty, when each other navigation waits? There is nothing before it to keep: at launch no screen
exists, and after another group was chosen the earlier screens must go in that call.

A navigation belongs to the turn of JavaScript that made it. Calls of one turn build on each other. A call of a later
turn starts from what is on the display and takes the place of what still waits, also when it changes nothing. A loader
is code of the app: it can navigate or choose a group itself, and that is later than the navigation that called it.

For every load that fails there is one uncaught error with the name of the route, if a navigation still waits for it or
an empty screen of that route is on the display. The next navigation asks for an empty screen again, also one that only
goes back to it. For every app that waits for its first screen there is at most one mount: when no screen lacks a
component any more, in whichever group. A root that lost its place to another one never mounts.

The model has the history on the display, the last navigation, and the routes that are there. It knows no promises: a
load ends in the turn that the plan says. The driver runs the real router and the real first mount, and looks after
each call and after each turn. The histories mix the calls of an app with answers in any order, answers for a group that
was left, native back gestures, guards, a router component that goes away, and a second root.

One loader that navigates to its own route, and a router that is created while another one waits, are not covered.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import {
  expected,
  groupOf,
  isCalls,
  run,
  type Call,
  type Event,
  type Group,
  type Loader,
  type Plan,
  type Seen,
  type Shown,
  type Turn,
} from '../test/route-loads-oracle.ts';

const authority =
  'docs/content/docs/guides/router.mdx, "Load a route when it opens"; the maintainers decided the rules in #1552';

const of = <const T extends string>(...names: T[]) => fc.constantFrom(...names);
const place = fc.integer({ min: 0, max: 2 });
const call: fc.Arbitrary<Call> = fc.oneof(
  { weight: 6, arbitrary: fc.tuple(of('push', 'replace', 'reset'), place) },
  fc.tuple(of('back')),
  fc.tuple(of('to the top')),
  { weight: 2, arbitrary: fc.tuple(of('tab'), fc.integer({ min: 0, max: 1 })) },
  { weight: 2, arbitrary: fc.tuple(of('group'), of('member', 'guest')) },
);
const event: fc.Arbitrary<Event> = fc.oneof(
  { weight: 6, arbitrary: fc.tuple(of('answers'), place, fc.boolean()) },
  { weight: 1, arbitrary: fc.tuple(of('late'), fc.boolean()) },
  {
    weight: 5,
    arbitrary: fc.tuple(of('swipe', 'guard', 'link', 'another root', 'start again')) as fc.Arbitrary<Event>,
  },
);
// A first route that opens itself would never be there.
const first = of('there', 'at once', 'slow', 'throws', 'leaves', 'opens');
const more = of('there', 'at once', 'slow', 'throws', 'leaves', 'goes');
const arbitrary: fc.Arbitrary<Plan> = fc.record({
  native: fc.boolean(),
  tabbed: fc.boolean(),
  begins: of('member', 'guest'),
  loaders: fc.tuple(first, more, more, first, more, more),
  turns: fc.array(fc.oneof(fc.array(call, { minLength: 1, maxLength: 3 }), event), { maxLength: 13 }),
});

type Options = { native?: boolean; tabbed?: boolean };
/** The turns first, then up to four of the generated ones. */
const before =
  (member: Loader[], guest: Loader[], turns: Turn[], { native = false, tabbed = false }: Options = {}) =>
  (base: Plan): Plan => ({
    native,
    tabbed,
    begins: 'member',
    loaders: [...member, ...guest] as Plan['loaders'],
    turns: [...turns, ...base.turns.slice(0, 4)],
  });
const there: Loader[] = ['there', 'there', 'there'];
const slow: Loader[] = ['there', 'slow', 'slow'];
const empty: Loader[] = ['slow', 'there', 'there'];
const push = (at: number): Turn => [['push', at]];
const choose = (...names: Group[]): Turn => names.map((name): Call => ['group', name]);
const loaded = (at: number): Turn => ['answers', at, true];
const fails = (at: number): Turn => ['answers', at, false];
const constructed = [
  { name: 'a route opens when it is there', enters: ['opens later'], build: before(slow, there, [push(1), loaded(1)]) },
  {
    name: 'two calls of one turn open together',
    enters: ['opens later'],
    build: before(slow, there, [
      [
        ['push', 1],
        ['push', 2],
      ],
      loaded(1),
      loaded(2),
    ]),
  },
  {
    name: 'a later navigation takes the place',
    enters: ['in vain'],
    build: before(slow, there, [push(1), push(2), loaded(1), loaded(2)]),
  },
  {
    name: 'a step back that changes nothing takes the place',
    enters: ['in vain'],
    build: before(slow, there, [push(1), [['back']], loaded(1)]),
  },
  {
    name: 'nobody waits for the load that fails',
    enters: ['fails in silence'],
    build: before(slow, there, [push(1), push(2), fails(1), loaded(2)]),
  },
  {
    name: 'a pushed route fails',
    enters: ['error'],
    build: before(slow, there, [push(1), fails(1), push(1), fails(1)]),
  },
  { name: 'a loader throws', enters: ['error'], build: before(['there', 'throws', 'slow'], there, [push(1), push(1)]) },
  {
    name: 'a loader opens another route',
    enters: ['goes'],
    build: before(['there', 'goes', 'there'], there, [push(2), push(1), loaded(1), push(1)]),
  },
  {
    name: 'the first loader opens the second route before it gives its component',
    enters: ['opens another'],
    build: before(['opens', 'there', 'there'], there, [[['back']]]),
  },
  {
    name: 'the empty first screen is asked for again by a push and by the way back',
    enters: ['back to an empty screen', 'error'],
    build: before(empty, there, [fails(0), push(1), fails(0), [['back']], fails(0), [['back']], loaded(0)]),
  },
  {
    name: 'a gesture goes back to an empty screen',
    enters: ['back to an empty screen'],
    build: before(empty, there, [fails(0), push(1), fails(0), ['swipe'], loaded(0)]),
  },
  {
    name: 'a tab shows the empty first screen again',
    enters: ['a tab with an empty screen', 'error'],
    build: before(empty, there, [fails(0), [['tab', 1]], fails(0), [['tab', 0]], fails(0), [['tab', 0]], loaded(0)], {
      tabbed: true,
    }),
  },
  {
    name: 'a tab opens when its first route is there',
    enters: ['opens later'],
    build: before(slow, there, [[['tab', 1]], loaded(2), push(2), [['tab', 0]], [['tab', 1]], [['tab', 1]]], {
      tabbed: true,
    }),
  },
  {
    name: 'an empty screen and a navigation wait for the same route',
    enters: ['error'],
    build: before(['throws', 'slow', 'slow'], there, [
      [
        ['push', 1],
        ['push', 0],
      ],
      [['push', 0]],
    ]),
  },
  {
    name: 'a guard is set while a navigation waits',
    enters: ['guard'],
    build: before(slow, there, [
      push(1),
      loaded(1),
      push(2),
      ['guard'],
      loaded(2),
      ['swipe'],
      ['swipe'],
      ['guard'],
      ['swipe'],
    ]),
  },
  {
    name: 'another group while a navigation waits',
    enters: ['late answer', 'another group'],
    build: before(slow, there, [push(1), choose('guest'), ['late', true]]),
  },
  {
    name: 'a late failure for a group that was left',
    enters: ['late answer', 'another group'],
    build: before(slow, empty, [push(1), choose('guest'), ['late', false], loaded(0)]),
  },
  {
    name: 'a group is chosen again while its first route loads',
    enters: ['chosen again', 'late answer'],
    build: before(empty, empty, [choose('guest'), choose('member'), ['late', true], ['late', false], loaded(0)]),
  },
  {
    name: 'a group is chosen again in one turn before the mount',
    enters: ['chosen again', 'late answer'],
    build: before(empty, there, [choose('guest', 'member'), ['late', false], loaded(0)], { native: true }),
  },
  {
    name: 'a loader chooses another group',
    enters: ['a loader leaves'],
    build: before(['there', 'leaves', 'slow'], empty, [push(1), ['late', true], loaded(0)]),
  },
  {
    name: 'the first loader chooses another group before the mount',
    enters: ['a loader leaves', 'mounts later'],
    build: before(['leaves', 'slow', 'slow'], empty, [loaded(0), ['late', true]], { native: true }),
  },
  {
    name: 'another group while the router component is away',
    enters: ['away'],
    build: before(slow, empty, [push(1), ['link'], choose('guest'), ['link'], loaded(0)]),
  },
  {
    name: 'a route opens while the router component is away',
    enters: ['away'],
    build: before(slow, there, [push(1), ['link'], loaded(1), ['link']]),
  },
  {
    name: 'the app mounts when its first route is there',
    enters: ['mounts later'],
    build: before(empty, there, [loaded(0), push(1)], { native: true }),
  },
  {
    name: 'another group mounts the app that waits',
    enters: ['mounts later', 'another group'],
    build: before(empty, there, [choose('guest'), ['late', false]], { native: true }),
  },
  {
    name: 'a navigation mounts the app that waits',
    enters: ['mounts later'],
    build: before(empty, there, [[['reset', 1]], fails(0)], { native: true }),
  },
  {
    name: 'the first route fails before the mount',
    enters: ['error', 'never mounts'],
    build: before(['slow', 'slow', 'slow'], there, [push(1), fails(1), fails(0), choose('guest')], { native: true }),
  },
  {
    name: 'another root takes the place',
    enters: ['lost its place'],
    build: before(empty, there, [['another root'], loaded(0)], { native: true }),
  },
  {
    name: 'the first route fails after another root took the place',
    enters: ['lost its place', 'error'],
    build: before(empty, there, [['another root'], fails(0)], { native: true }),
  },
  {
    name: 'the mount starts again',
    enters: ['started again', 'mounts later'],
    build: before(empty, there, [['start again'], loaded(0)], { native: true }),
  },
  {
    name: 'the mount starts again and its route fails',
    enters: ['started again', 'error'],
    build: before(empty, there, [['start again'], fails(0), ['start again'], loaded(0)], { native: true }),
  },
];

const front = ({ tab, stacks }: Shown, tabbed: boolean) =>
  stacks.length === 1 ? stacks[0] : tabbed ? (stacks[tab] ?? stacks[0]) : stacks[0];
const groupsOf = ({ stacks }: Shown) => [...new Set(stacks.flat().map(([path]) => groupOf(path)))];
const paths = ({ tab, stacks }: Shown) => [
  tab,
  stacks.map((stack) => stack.map(([path, , guarded]) => [path, guarded])),
];
const holes = ({ stacks }: Shown) => stacks.map((stack) => stack.map(([, hole]) => hole));
const choices = (turn: Turn) => (isCalls(turn) ? turn.filter(([what]) => what === 'group').length : 0);

function* reached({ native, tabbed, begins, turns, loaders }: Plan, _: unknown, owed: Seen[]) {
  let chosen = 0;
  if (groupsOf(owed[0].shown)[0] !== begins) yield 'a loader leaves';
  if (owed[0].shown.stacks[0].length > 1) yield 'opens another';
  for (const [at, turn] of turns.entries()) {
    const [was, is] = [owed[at], owed[at + 1]];
    const moved = JSON.stringify(paths(was.shown)) !== JSON.stringify(paths(is.shown));
    const [what] = isCalls(turn) ? [] : turn;
    const did = (...names: string[]) =>
      isCalls(turn) ? turn.some(([name]) => names.includes(name)) : names.includes(what!);
    const left = groupsOf(was.shown)[0] !== groupsOf(is.shown)[0];
    if (what === 'answers' && moved) yield 'opens later';
    if (what === 'answers' && !moved && turn[2] && isCalls(turns[at - 1] ?? turn)) yield 'in vain';
    if (what === 'answers' && !turn[2] && !is.errors.length) yield 'fails in silence';
    if (is.errors.length) yield 'error';
    if (did('push') && loaders.includes('goes') && is.shown.stacks[0].length < was.shown.stacks[0].length) yield 'goes';
    const hole = front(is.shown, tabbed).at(-1)![1];
    if (hole && did('back', 'swipe') && moved && !left) yield 'back to an empty screen';
    if (hole && did('tab') && was.shown.tab !== is.shown.tab) yield 'a tab with an empty screen';
    if (is.prevented) yield 'guard';
    if (left && choices(turn)) yield 'another group';
    if (left && !choices(turn)) yield 'a loader leaves';
    if (choices(turn) && (chosen += choices(turn)) > 1) yield 'chosen again';
    if (what === 'late' && (chosen || groupsOf(owed[0].shown)[0] !== begins)) yield 'late answer';
    if (what === 'link' && was.drawn) yield 'away';
    if (native && !was.mounts[0]) {
      if (is.mounts[0]) yield 'mounts later';
      if (what === 'another root') yield 'lost its place';
      if (what === 'start again') yield 'started again';
    }
    if (native && !is.mounts[0] && !holes(is.shown).flat().includes(true)) yield 'never mounts';
  }
}
const histories = {
  arbitrary,
  states: [...new Set(constructed.flatMap((c) => c.enters))],
  runs: 100,
  fixedSeeds: [20261228],
  constructed,
};

const seen = (trace: readonly Observation[]) => trace.map((o) => o.value as Seen);
const drive = (plan: Plan, observe: (checkpoint: string, value: unknown) => void) =>
  run(plan, (turn) => observe('turn', turn));
/** Compares what `mine` picks from each turn. */
const turnsOf =
  (law: string, mine: (turn: Seen, at: number, plan: Plan, owed: Seen[]) => unknown) =>
  (plan: Plan, trace: readonly Observation[], owed: Seen[]) =>
    differs(
      'turn',
      law,
      seen(trace).map((turn, at) => turn.broken ?? mine(turn, at, plan, owed)),
      owed.map((turn, at) => mine(turn, at, plan, owed)),
    ) ?? pass;
const change = (f: (turn: Seen, at: number, all: Seen[]) => Seen) => (trace: readonly Observation[]) => {
  const all = seen(trace);
  return trace.map((o, at) => ({ ...o, value: f(all[at], at, all) }));
};
const everywhere = <T>({ calls, shown, drawn }: Seen, pick: (shown: Shown) => T) => [
  calls.map((c) => pick(c.shown)),
  pick(shown),
  drawn && pick(drawn),
];
const common = { histories, model: expected, reached, driver: drive };

oracleProperty<Plan, Seen[]>({
  ...common,
  id: 'route-loads-group',
  owns: ['packages/router-core/src/history.js#createRouter'],
  law: {
    statement:
      'For every history, from the call that chooses a group on, no screen of another group is in the history or drawn, whatever loads answer later.',
    authority,
    limits: 'What the router gives to its screens. How a host takes a screen away is not covered.',
  },
  check: turnsOf('one group', (turn) => [
    everywhere(turn, groupsOf),
    turn.groups.filter(([drawn, active]) => drawn !== active),
  ]),
  calibrations: [
    {
      name: 'the earlier screens stay while the new first one loads',
      law: 'one group',
      history: { constructed: 'a late failure for a group that was left' },
      corrupt: change((turn, at, all) => (at === 2 ? { ...turn, shown: all[1].shown, drawn: all[1].drawn } : turn)),
    },
    {
      name: 'an earlier screen is drawn once more for a moment',
      law: 'one group',
      history: { constructed: 'another group while a navigation waits' },
      corrupt: change((turn, at) => (at === 3 ? { ...turn, groups: [['member', 'guest']] } : turn)),
    },
  ],
});

oracleProperty<Plan, Seen[]>({
  ...common,
  id: 'route-loads-last-navigation',
  owns: ['packages/router-core/src/history.js#createRouter'],
  law: {
    statement:
      'For every history, the screens are those of the last navigation whose routes are there, and an older one that still waits changes nothing any more.',
    authority,
    limits: 'The history, its tabs and its guards. Links and the back button of a browser are not covered.',
  },
  check: turnsOf('last navigation', (turn) => [
    everywhere(turn, paths),
    turn.calls.map((c) => c.refused),
    turn.prevented,
  ]),
  calibrations: [
    {
      name: 'the load that answers first wins',
      law: 'last navigation',
      history: { constructed: 'a later navigation takes the place' },
      corrupt: change((turn, at) =>
        at === 3
          ? { ...turn, shown: { ...turn.shown, stacks: [[...turn.shown.stacks[0], ['/member-a', false, false]]] } }
          : turn,
      ),
    },
    {
      name: 'a route is in the history before it is there',
      law: 'last navigation',
      history: { constructed: 'a route opens when it is there' },
      corrupt: change((turn, at, all) => (at === 1 ? { ...turn, shown: all[2].shown } : turn)),
    },
  ],
});

oracleProperty<Plan, Seen[]>({
  ...common,
  id: 'route-loads-one-error',
  owns: ['packages/router-core/src/history.js#createRouter', 'packages/core/src/first-mount.js'],
  law: {
    statement:
      'For every load that fails while a navigation or an empty screen on the display waits for it, there is exactly one uncaught error, with the name of the route, and none for any other load.',
    authority,
    limits: 'The order of two errors of one turn is not decided.',
  },
  check: turnsOf('one error', (turn) => turn.errors),
  calibrations: [
    {
      name: 'the mount and the screen both report it',
      law: 'one error',
      history: { constructed: 'the first route fails before the mount' },
      corrupt: change((turn) => ({ ...turn, errors: [...turn.errors, ...turn.errors] })),
    },
    {
      name: 'a load that nobody waits for is reported',
      law: 'one error',
      history: { constructed: 'nobody waits for the load that fails' },
      corrupt: change((turn, at) => (at === 3 ? { ...turn, errors: ['/member-a'] } : turn)),
    },
    {
      name: 'the way back to an empty screen does not ask again',
      law: 'one error',
      history: { constructed: 'the empty first screen is asked for again by a push and by the way back' },
      corrupt: change((turn, at) => (at === 5 ? { ...turn, errors: [] } : turn)),
    },
    {
      name: 'a tab that shows an empty screen does not ask again',
      law: 'one error',
      history: { constructed: 'a tab shows the empty first screen again' },
      corrupt: change((turn, at) => (at === 5 ? { ...turn, errors: [] } : turn)),
    },
  ],
});

oracleProperty<Plan, Seen[]>({
  ...common,
  id: 'route-loads-always-a-screen',
  owns: ['packages/router-core/src/history.js#createRouter'],
  law: {
    statement:
      'For every history there is always a screen. Only the first one at launch or of a group that was just chosen can be empty, and it is drawn again as soon as its component is there.',
    authority,
    limits: 'What the router gives to its screens, at each moment that it gives something.',
  },
  check: turnsOf('a screen', (turn) => everywhere(turn, holes)),
  calibrations: [
    {
      name: 'a rejected push leaves an empty page',
      law: 'a screen',
      history: { constructed: 'a pushed route fails' },
      corrupt: change((turn, at) =>
        at === 2
          ? { ...turn, shown: { ...turn.shown, stacks: [[...turn.shown.stacks[0], ['/member-a', true, false]]] } }
          : turn,
      ),
    },
    {
      name: 'the screen stays empty although its component is there',
      law: 'a screen',
      history: { constructed: 'a group is chosen again while its first route loads' },
      corrupt: change((turn, at, all) => (at === 5 ? { ...turn, drawn: all[4].drawn } : turn)),
    },
  ],
});

oracleProperty<Plan, Seen[]>({
  ...common,
  id: 'route-loads-one-mount',
  owns: ['packages/router-core/src/history.js#createRouter', 'packages/core/src/first-mount.js'],
  law: {
    statement:
      'For every app that waits for its first screen, there is at most one mount, and none after another root took its place or after that load failed, until the mount is started again.',
    authority,
    limits: 'One router. A root that another router waits for is not covered.',
  },
  check: turnsOf('one mount', (turn) => turn.mounts),
  calibrations: [
    {
      name: 'it mounts twice',
      law: 'one mount',
      history: { constructed: 'the app mounts when its first route is there' },
      corrupt: change((turn) => (turn.mounts[0] ? { ...turn, mounts: [2, 0] } : turn)),
    },
    {
      name: 'a root that lost its place mounts',
      law: 'one mount',
      history: { constructed: 'another root takes the place' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, mounts: [1, 1] } : turn)),
    },
    {
      name: 'the answer for the group that was left mounts the app',
      law: 'one mount',
      history: { constructed: 'a group is chosen again in one turn before the mount' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, mounts: [1, 0] } : turn)),
    },
  ],
});

oracleProperty<Plan, Seen[]>({
  ...common,
  id: 'route-loads-another-group-mounts',
  owns: ['packages/router-core/src/history.js#createRouter', 'packages/core/src/first-mount.js'],
  law: {
    statement:
      'For every app that waits for its first screen, the choice of another group mounts it as soon as the first screen of that group is there, also when the first load never answers.',
    authority,
    limits: 'An app whose first load failed before stays without a mount.',
  },
  check: turnsOf('the group mounts', (turn, at, plan, owed) => {
    const changed = plan.turns.slice(0, at).some((t) => choices(t)) || groupsOf(owed[0].shown)[0] !== plan.begins;
    return plan.native && changed ? [turn.mounts[0], turn.drawn && groupsOf(turn.drawn)] : null;
  }),
  calibrations: [
    {
      name: 'the first load of the earlier group holds the mount back',
      law: 'the group mounts',
      history: { constructed: 'another group mounts the app that waits' },
      corrupt: change((turn, at) => (at === 1 ? { ...turn, mounts: [0, 0], drawn: null } : turn)),
    },
  ],
});
