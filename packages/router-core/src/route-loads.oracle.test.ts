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
goes back to it, and each navigation asks once, when it is called. For every app that waits for its first screen there
is at most one mount: when no screen lacks a component any more, in whichever group. A root that lost its place to
another one never mounts.

The model has the history on the display, the last navigation, and the routes that are there. A load ends
in the turn that the plan says. What goes on after an `await` does so in the order of JavaScript. The driver runs the real router and the real first mount, and looks after
each call and after each turn, and at each array of screens that the router gives. The histories mix the calls of an app
with answers in any order, also in one turn, answers for a group that was left, native back gestures, guards that end
each other, a router component that goes away, and a second root. The loaders open their own route or each other, choose
a group, end guards, and end or start the root, some only when they are called again or after an `await`. One can be
slow at first and at once later. The errors include values that have no text.

When an empty screen fails in the turn in which another one takes its place, or two loads of one navigation fail in one
turn, by answers from outside, no rule says which comes first. The history is compared as always, but only one of the
errors is owed, and the others may come once. If the app waited for that empty screen, it can be mounted or not, and
the comparison ends there. Only the bound of one mount is still checked, to the end of every history.

What goes on after an `await` is a later turn, in a loader and in the app. A turn ends behind the code that waited to
go on when its first navigation was called, because JavaScript gives no sign between two such parts. So a loader and
the app that go on at the same moment are in one turn: what they open waits together. The histories have both, with a
slow and with a ready route, in the same turn and in the next.

A turn also begins when a group is chosen and when the app is mounted, because the router looks at the loaders of the
display then. No rule says so: it is what the router does, and an open question. It only decides whether code three
steps deep still belongs to the turn.

A load that somebody answers from outside gives its component some steps later in the same turn. No rule says whether
code that goes on in that turn sees the screen filled already, so for such a call only this one flag of this one route is not compared. That is an open question, not a rule. The flag is
compared at the end of the turn, and the reach of `a flag that is not compared` says how often it was left out.

A loader that throws is heard of two steps later. A navigation that asks for the same route in between hears of it one
step after the others, and so does the first mount. What takes its place in that step, or ends the root, leaves nobody who waits.
This is a limit of the law of one error, decided by the maintainers. It was met in 1 of 3,000 random orders.

A router that is created while another one waits is not covered.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import {
  expected,
  groupOf,
  isCalls,
  run,
  type Call,
  type CallSeen,
  type Event,
  type Group,
  type Guard,
  type Loader,
  type More,
  type Plan,
  type Seen,
  type Shown,
  type Turn,
  type Visit,
} from '../test/route-loads-oracle.ts';

const authority =
  'docs/content/docs/guides/router.mdx, "Load a screen when it opens"; the maintainers decided the rules in #1552';

const of = <const T extends string>(...names: T[]) => fc.constantFrom(...names);
const place = fc.integer({ min: 0, max: 2 });
const call: fc.Arbitrary<Call> = fc.oneof(
  { weight: 6, arbitrary: fc.tuple(of('push', 'replace', 'reset'), place) },
  fc.tuple(of('push', 'replace', 'reset'), fc.integer({ min: 3, max: 4 })),
  fc.tuple(of('back')),
  fc.tuple(of('to the top')),
  { weight: 2, arbitrary: fc.tuple(of('tab'), fc.integer({ min: 0, max: 1 })) },
  { weight: 2, arbitrary: fc.tuple(of('group'), of('member', 'guest')) },
  { weight: 5, arbitrary: fc.tuple(of('answers'), place, fc.boolean()) },
);
const navigation = call.filter(([what]) => what !== 'answers');
const awaits = fc.constantFrom<(1 | 2)[]>(1, 2);
const more: fc.Arbitrary<More> = fc.record(
  { later: fc.tuple(awaits, navigation), next: navigation },
  { requiredKeys: ['next'] },
);
const event: fc.Arbitrary<Event> = fc.oneof(
  { weight: 3, arbitrary: fc.tuple(of('goes on'), navigation, awaits, navigation) },
  { weight: 1, arbitrary: fc.tuple(of('goes on'), navigation, awaits, navigation, more) },
  fc.tuple(of('late'), fc.boolean()),
  { weight: 2, arbitrary: fc.tuple(of('guard'), of('counts', 'ends the others', 'goes back')) },
  { weight: 2, arbitrary: fc.tuple(of('swipe')) },
  { weight: 3, arbitrary: fc.tuple(of('link', 'another root', 'start again', 'closed again')) as fc.Arbitrary<Event> },
);
const loader = fc.oneof(
  { weight: 2, arbitrary: of('there', 'slow') },
  {
    weight: 3,
    arbitrary: of(
      'at once',
      'throws',
      'leaves',
      'goes',
      'ends',
      'starts',
      'starts at once',
      'opens',
      'opens later',
      'opens b later',
      'mends, opens',
      'mends, opens later',
      'frees',
      'mends',
      'wavers',
    ),
  },
);
const arbitrary: fc.Arbitrary<Plan> = fc.record({
  native: fc.boolean(),
  tabbed: fc.boolean(),
  begins: of('member', 'guest'),
  loaders: fc.tuple(loader, loader, loader, loader, loader, loader),
  turns: fc.array(
    fc.oneof({ weight: 2, arbitrary: fc.array(call, { minLength: 1, maxLength: 3 }) }, { weight: 1, arbitrary: event }),
    { maxLength: 13 },
  ),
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
/** Asks for a route that throws, and once more right after its loader has thrown. `later` may take the place of that. */
const thrownTwice = (later?: More['later']) =>
  before(['there', 'slow', 'throws'], there, [
    ['goes on', ['push', 2], 1, ['push', 1], { ...(later && { later }), next: ['push', 2] }],
  ]);
const push = (at: number): Turn => [['push', at]];
const choose = (...names: Group[]): Turn => names.map((name): Call => ['group', name]);
const loaded = (at: number): Turn => [['answers', at, true]];
const fails = (at: number): Turn => [['answers', at, false]];
const guard = (does: Guard): Turn => ['guard', does];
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
    name: 'a loader opens its own route',
    enters: ['opens its own route'],
    build: before(['there', 'opens', 'there'], there, [push(1), [['back']]]),
  },
  {
    name: 'two loaders open each other',
    enters: ['a loader opens what opens another'],
    build: before(['opens', 'goes', 'there'], there, [loaded(1), [['back']]]),
  },
  {
    name: 'a loader goes on after an await while a navigation waits',
    enters: ['code goes on while a navigation waits', 'opens later'],
    build: before(['there', 'opens later', 'slow'], there, [push(1), loaded(1), push(2), loaded(2)]),
  },
  {
    name: 'two loaders go on together',
    enters: ['what goes on joins the navigation that waits', 'code goes on while a navigation waits'],
    build: before(['mends, opens later', 'slow', 'opens later'], there, [push(2), loaded(1), loaded(2), loaded(0)]),
  },
  {
    name: 'the app goes on in the turn of a loader that opened a slow route',
    enters: ['what goes on joins the navigation that waits', 'opens later'],
    build: before(['there', 'opens b later', 'slow'], there, [
      ['goes on', ['push', 1], 1, ['push', 0]],
      loaded(1),
      loaded(2),
    ]),
  },
  {
    name: 'the app goes on after the turn of a loader that opened a slow route',
    enters: ['what goes on takes the place'],
    build: before(['there', 'opens b later', 'slow'], there, [
      ['goes on', ['push', 1], 2, ['push', 0]],
      loaded(1),
      loaded(2),
    ]),
  },
  {
    name: 'the app goes on after its own navigation to a slow route',
    enters: ['what goes on takes the place'],
    build: before(slow, there, [['goes on', ['push', 1], 1, ['push', 0]], loaded(1)]),
  },
  {
    name: 'the app goes on after a route that is there, and no component draws it',
    enters: ['two parts'],
    build: before(there, there, [['link'], ['goes on', ['push', 1], 1, ['reset', 0]]]),
  },
  {
    name: 'the app goes on to a route of the other group',
    enters: ['two parts', 'a route of the other group'],
    build: before(there, there, [['goes on', ['push', 1], 1, ['push', 3]]]),
  },
  {
    name: 'a loader that threw is asked again by what goes on, in the turn of an answer',
    enters: ['a loader acts when it is called again', 'fails in silence'],
    build: before(['mends, opens later', 'opens b later', 'throws'], there, [
      [
        ['replace', 2],
        ['answers', 0, false],
      ],
    ]),
  },
  {
    name: 'a navigation that asks for a load that has just thrown is replaced before it hears',
    enters: ['replaced before it hears', 'what goes on joins the navigation that waits'],
    build: before(['mends, opens later', 'opens b later', 'mends'], there, [['goes on', ['push', 2], 1, ['push', 2]]]),
  },
  {
    name: 'a route that has just thrown is asked for again, and replaced one await later',
    enters: ['replaced before it hears', 'two parts'],
    build: thrownTwice([1, ['push', 0]]),
  },
  {
    name: 'a route that has just thrown is asked for again, and replaced two awaits later',
    enters: ['error', 'two parts'],
    build: thrownTwice([2, ['push', 0]]),
  },
  {
    name: 'a route that has just thrown is asked for again, and not replaced',
    enters: ['error', 'two parts'],
    build: thrownTwice(),
  },
  {
    name: 'the root starts again after the mount said that the first route failed',
    enters: ['error', 'a loader starts the root'],
    build: before(
      empty,
      ['mends', 'starts', 'there'],
      [['goes on', ['group', 'guest'], 1, ['back'], { later: [2, ['push', 1]], next: ['back'] }]],
      { native: true },
    ),
  },
  {
    name: 'code goes on in the turn in which the empty screen is answered',
    enters: ['a flag that is not compared', 'code goes on while a navigation waits'],
    build: before(['slow', 'opens later', 'there'], there, [
      [
        ['push', 1],
        ['answers', 0, true],
      ],
    ]),
  },
  {
    name: 'the root ends before the mount says that the first route failed',
    enters: ['replaced before it hears', 'a loader ends the root'],
    build: before(empty, ['mends', 'ends', 'there'], [['goes on', ['group', 'guest'], 2, ['push', 1]]], {
      native: true,
    }),
  },
  {
    name: 'the root starts again before the mount says that the first route failed',
    enters: ['replaced before it hears', 'a loader starts the root'],
    build: before(empty, ['mends', 'starts', 'there'], [['goes on', ['group', 'guest'], 2, ['push', 1]]], {
      native: true,
    }),
  },
  {
    name: 'a loader goes on and chooses the group of another',
    enters: ['a loader leaves', 'mounts later'],
    build: before(['opens later', 'leaves', 'there'], empty, [loaded(0)], { native: true }),
  },
  {
    name: 'the retry of an empty screen opens another route',
    enters: ['a loader acts when it is called again', 'filled at once'],
    build: before(['mends, opens', 'there', 'there'], there, [push(2), [['back']]]),
  },
  {
    name: 'the retry of an empty screen goes on while the navigation waits',
    enters: ['a loader acts when it is called again', 'code goes on while a navigation waits'],
    build: before(['mends, opens later', 'there', 'slow'], there, [push(2), loaded(2), loaded(0)]),
  },
  {
    name: 'two loaders choose each other',
    enters: ['two loaders choose each other'],
    build: before(['leaves', 'there', 'there'], ['leaves', 'there', 'there'], [loaded(0), ['late', true]]),
  },
  {
    name: 'two loaders choose each other before the mount',
    enters: ['two loaders choose each other', 'mounts later'],
    build: before(['leaves', 'there', 'there'], ['leaves', 'there', 'there'], [loaded(0)], { native: true }),
  },
  {
    name: 'a first loader starts the root again and has its component at once',
    enters: ['a loader starts the root'],
    build: before(['starts at once', 'there', 'there'], there, [push(1)], { native: true }),
  },
  {
    name: 'a route of the other group and one that does not exist are refused',
    enters: ['a route of the other group', 'no route', 'opens later'],
    build: before(slow, there, [push(1), push(3), push(4), loaded(1)]),
  },
  {
    name: 'the host reports a closed screen while a navigation waits',
    enters: ['closed again while a navigation waits', 'opens later'],
    build: before(slow, there, [push(1), ['closed again'], loaded(1)]),
  },
  {
    name: 'two loads of one navigation fail in one turn',
    enters: ['either error'],
    build: before(slow, there, [
      [
        ['push', 1],
        ['push', 2],
      ],
      [
        ['answers', 1, false],
        ['answers', 2, false],
      ],
      push(1),
    ]),
  },
  {
    name: 'an empty screen has its component at once when it is asked for again',
    enters: ['filled at once'],
    build: before(['mends', 'there', 'there'], there, [push(1), [['back']]]),
  },
  {
    name: 'a loader is slow first and at once later',
    enters: ['filled at once', 'error'],
    build: before(['wavers', 'slow', 'there'], there, [fails(0), push(1), loaded(1)]),
  },
  {
    name: 'a loader ends the guard of the screen that opens it',
    enters: ['frees while a navigation waits'],
    build: before(['there', 'frees', 'there'], there, [guard('counts'), push(1), [['back']], ['swipe']]),
  },
  {
    name: 'a loader ends the guard of a screen that is gone',
    enters: ['ends the guard of a screen that is gone'],
    build: before(['there', 'there', 'frees'], there, [push(1), guard('counts'), [['back']], push(2)]),
  },
  {
    name: 'an answer, a navigation and another group in one turn',
    enters: ['an answer and a group in one turn', 'another group'],
    build: before(slow, slow, [
      push(1),
      [
        ['answers', 1, true],
        ['push', 2],
        ['group', 'guest'],
      ],
      ['late', true],
    ]),
  },
  {
    name: 'a guard ends the other one',
    enters: ['a guard that ends the others'],
    build: before(there, there, [push(1), guard('ends the others'), ['swipe'], ['swipe'], guard('counts'), ['swipe']]),
  },
  {
    name: 'a guard goes back itself',
    enters: ['a guard that goes back'],
    build: before(there, there, [push(1), push(2), guard('goes back'), ['swipe'], ['swipe']]),
  },
  {
    name: 'two guards count',
    enters: ['a guard that counts'],
    build: before(there, there, [push(1), guard('counts'), ['swipe'], ['swipe']]),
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
    enters: ['a guard that counts'],
    build: before(slow, there, [
      push(1),
      loaded(1),
      push(2),
      guard('counts'),
      loaded(2),
      ['swipe'],
      ['swipe'],
      guard('counts'),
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
    name: 'the empty first screen fails when another one takes its place before the mount',
    enters: ['a mount that no rule decides'],
    build: before(
      ['slow', 'slow', 'there'],
      there,
      [
        [['reset', 1]],
        [
          ['answers', 0, false],
          ['answers', 1, true],
        ],
        ['start again'],
        ['start again'],
      ],
      { native: true },
    ),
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
    name: 'the first loader ends the root',
    enters: ['a loader ends the root'],
    build: before(['ends', 'there', 'there'], there, [loaded(0), ['start again']], { native: true }),
  },
  {
    name: 'the first loader starts the root again',
    enters: ['a loader starts the root', 'mounts later'],
    build: before(['starts', 'there', 'there'], there, [loaded(0), ['start again']], { native: true }),
  },
  {
    name: 'the mount starts again when it is over',
    enters: ['started after the mount'],
    build: before(there, there, [['start again'], push(1), ['start again']], { native: true }),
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

const front = ({ tab, stacks }: Shown, tabbed: boolean) => (tabbed && stacks[tab]) || stacks[0];
const groupsOf = ({ stacks }: Shown) => groupsIn(stacks.flat());
const groupsIn = (visits: Visit[]) => [...new Set(visits.map(({ path }) => groupOf(path)))];
const visits = ({ tab, stacks }: Shown) => JSON.stringify([tab, stacks.map((stack) => stack.map(({ id }) => id))]);
const choices = (turn: Turn) => (isCalls(turn) ? turn.filter(([what]) => what === 'group').length : 0);

function* reached({ native, tabbed, begins, turns, loaders }: Plan, _: unknown, owed: Seen[]) {
  const chosen = new Set([begins]);
  for (const { notes } of owed) yield* notes;
  if (turns.some((turn) => turn[0] === 'goes on')) yield 'two parts';
  if (groupsOf(owed[0].shown)[0] !== begins) yield 'a loader leaves';
  if (owed[0].shown.stacks[0].length > 1) yield 'opens another';
  for (const [at, turn] of turns.slice(0, owed.length - 1).entries()) {
    const [was, is] = [owed[at], owed[at + 1]];
    const moved = visits(was.shown) !== visits(is.shown);
    const [what] = isCalls(turn) ? [] : turn;
    const did = (...names: string[]) =>
      isCalls(turn) ? turn.some(([name]) => names.includes(name)) : names.includes(what!);
    const left = groupsOf(was.shown)[0] !== groupsOf(is.shown)[0];
    if (isCalls(turn) && turn.every(([name]) => name === 'answers') && moved) yield 'opens later';
    if (is.errors.length) yield 'error';
    if (is.either) yield 'either error';
    if (is.either?.mount) yield 'a mount that no rule decides';
    if (did('push') && loaders.includes('goes') && is.shown.stacks[0].length < was.shown.stacks[0].length) yield 'goes';
    const hole = front(is.shown, tabbed).at(-1)!.empty;
    if (hole && did('back', 'swipe') && moved && !left) yield 'back to an empty screen';
    if (hole && did('tab') && was.shown.tab !== is.shown.tab) yield 'a tab with an empty screen';
    if (left && choices(turn)) yield 'another group';
    if (left && !choices(turn)) yield 'a loader leaves';
    for (const c of isCalls(turn) ? turn : []) {
      if (c[0] !== 'group') continue;
      if (chosen.has(c[1])) yield 'chosen again';
      chosen.add(c[1]);
    }
    if (what === 'late' && (chosen.size > 1 || groupsOf(owed[0].shown)[0] !== begins)) yield 'late answer';
    if (what === 'link' && was.drawn) yield 'away';
    if (native && !was.mounts[0]) {
      if (is.mounts[0]) yield 'mounts later';
      if (what === 'another root') yield 'lost its place';
      if (what === 'start again') yield 'started again';
    }
    if (native && !is.mounts[0] && !is.shown.stacks.flat().some(({ empty }) => empty)) yield 'never mounts';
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
      seen(trace)
        .filter((turn, at) => turn.broken || at < owed.length)
        .map((turn, at) => turn.broken ?? mine(turn, at, plan, owed)),
      owed.map((turn, at) => mine(turn, at, plan, owed)),
    ) ?? pass;
const change = (f: (turn: Seen, at: number, all: Seen[]) => Seen) => (trace: readonly Observation[]) => {
  const all = seen(trace);
  return trace.map((o, at) => ({ ...o, value: f(all[at], at, all) }));
};
/** What `pick` finds in the visits after each call, after the turn, and in what the screens were given last. */
const everywhere = <T>({ calls, shown, drawn }: Seen, owed: Seen, pick: (visits: Visit[]) => T) => {
  const { either } = owed;
  const all = ({ tab, stacks }: Shown) => [tab, stacks.map(pick)];
  const after = ({ shown: { tab, stacks } }: CallSeen, at: number) => {
    const { undecided = [] } = owed.calls[at] ?? {};
    const known = (v: Visit) => ({ ...v, empty: v.empty && !undecided.includes(v.path) });
    return all({ tab, stacks: stacks.map((stack) => stack.map(known)) });
  };
  return [calls.map(after), all(shown), either?.mount ? null : drawn && pick(drawn)];
};
/** The errors, or those of the model when `errors` has only ones that are allowed, each once. */
function reported({ errors }: Seen, { either, errors: owed }: Seen) {
  const allowed =
    either && errors.length && errors.every((path, at) => either.errors.includes(path) && errors.indexOf(path) === at);
  return allowed ? owed : errors;
}
/** The first array that the screens were given although the rules do not pass through it, or not after the others. */
function stray({ published }: Seen, { passed }: Seen, pick: (visits: Visit[]) => unknown) {
  const owed = passed.map((stack) => JSON.stringify(pick(stack)));
  let at = 0;
  for (const given of published.map((stack) => JSON.stringify(pick(stack)))) {
    at = owed.indexOf(given, at);
    if (at < 0) return given;
  }
  return null;
}
const places = (stack: Visit[]) => stack.map(({ path, id, guarded }) => [path, id, guarded]);
const holes = (stack: Visit[]) => stack.map(({ id, empty }) => [id, empty]);
const visit = (path: string, id: number, empty = false): Visit => ({ path, id, empty, guarded: false });
/** One more screen on top of the first stack. */
const onTop = (turn: Seen, more: Visit): Seen => ({
  ...turn,
  shown: { ...turn.shown, stacks: [[...turn.shown.stacks[0], more]] },
});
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
  check: turnsOf('one group', (turn, at, _, owed) => [
    everywhere(turn, owed[at], groupsIn),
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
    limits:
      'The history, its tabs and its guards. Links and the back button of a browser are not covered. Code that already waits to go on when the first navigation of a turn is called counts as part of that turn.',
  },
  check: turnsOf('last navigation', (turn, at, _, owed) => [
    everywhere(turn, owed[at], places),
    stray(turn, owed[at], places),
    turn.calls.map((c) => c.refused),
    turn.prevented,
  ]),
  calibrations: [
    {
      name: 'the load that answers first wins',
      law: 'last navigation',
      history: { constructed: 'a later navigation takes the place' },
      corrupt: change((turn, at) => (at === 3 ? onTop(turn, visit('/member-a', 1)) : turn)),
    },
    {
      name: 'the first of two parts opens the wrong route and the second one hides it',
      law: 'last navigation',
      history: { constructed: 'the app goes on after a route that is there, and no component draws it' },
      corrupt: change((turn, at) =>
        at === 2 ? { ...turn, calls: [{ ...turn.calls[0], shown: turn.shown }, turn.calls[1]] } : turn,
      ),
    },
    {
      name: 'what goes on is ignored where the router must refuse it',
      law: 'last navigation',
      history: { constructed: 'the app goes on to a route of the other group' },
      corrupt: change((turn, at) =>
        at === 1 ? { ...turn, calls: [turn.calls[0], { ...turn.calls[1], refused: false }] } : turn,
      ),
    },
    {
      name: 'the screens are given what they had before',
      law: 'last navigation',
      history: { constructed: 'a route opens when it is there' },
      corrupt: change((turn, at, all) => (at === 2 ? { ...turn, drawn: all[1].drawn } : turn)),
    },
    {
      name: 'the route is given alone for a moment',
      law: 'last navigation',
      history: { constructed: 'a route opens when it is there' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, published: [[visit('/member-a', 1)]] } : turn)),
    },
    {
      name: 'the screens are the same but another visit',
      law: 'last navigation',
      history: { constructed: 'a step back that changes nothing takes the place' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, drawn: [visit('/member', 1)] } : turn)),
    },
    {
      name: 'the guard that the loader ended comes back',
      law: 'last navigation',
      history: { constructed: 'a loader ends the guard of the screen that opens it' },
      corrupt: change((turn, at, all) => (at === 3 ? { ...turn, shown: all[1].shown, drawn: all[1].drawn } : turn)),
    },
    {
      name: 'a guard that another one ended is asked',
      law: 'last navigation',
      history: { constructed: 'a guard ends the other one' },
      corrupt: change((turn, at) => (at === 3 ? { ...turn, prevented: 2 } : turn)),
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
      'For every load that fails while a navigation or an empty screen on the display waits for it, there is exactly one uncaught error, with the name of the route, and none for any other load. Each navigation asks once for the routes that it opens and for an empty screen on the display, when it is called.',
    authority,
    limits:
      'The order of two errors of one turn is not decided. If one of them leaves nobody who waits for the other, the other may be reported or not. A navigation that asks for a load that has just thrown hears of it one step later, and so does the first mount. If another navigation or start takes its place in that step, or the root ends in it, there is no error.',
  },
  check: turnsOf('one error', (turn, at, _, owed) => [
    reported(turn, owed[at]),
    turn.asked,
    turn.calls.map((c) => c.asked),
  ]),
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
      name: 'two loads of one navigation fail in one turn and nobody hears of it',
      law: 'one error',
      history: { constructed: 'two loads of one navigation fail in one turn' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, errors: [] } : turn)),
    },
    {
      name: 'one of two loads that fail in one turn is reported twice',
      law: 'one error',
      history: { constructed: 'two loads of one navigation fail in one turn' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, errors: ['/member-a', '/member-a'] } : turn)),
    },
    {
      name: 'a navigation that was replaced before it heard of the failure is reported',
      law: 'one error',
      history: { constructed: 'a route that has just thrown is asked for again, and replaced one await later' },
      corrupt: change((turn, at) => (at === 1 ? { ...turn, errors: ['/member-b'] } : turn)),
    },
    {
      name: 'the mount said that the first route failed before the root started again, and nobody hears of it',
      law: 'one error',
      history: { constructed: 'the root starts again after the mount said that the first route failed' },
      corrupt: change((turn, at) => (at === 1 ? { ...turn, errors: [] } : turn)),
    },
    {
      name: 'a navigation that heard of the failure before it was replaced does not report it',
      law: 'one error',
      history: { constructed: 'a route that has just thrown is asked for again, and replaced two awaits later' },
      corrupt: change((turn, at) => (at === 1 ? { ...turn, errors: [] } : turn)),
    },
    {
      name: 'a navigation that asks for a route that has just thrown never hears of it',
      law: 'one error',
      history: { constructed: 'a route that has just thrown is asked for again, and not replaced' },
      corrupt: change((turn, at) => (at === 1 ? { ...turn, errors: [] } : turn)),
    },
    {
      name: 'a loader that threw and that nobody waits for counts as one that runs',
      law: 'one error',
      history: { constructed: 'a loader that threw is asked again by what goes on, in the turn of an answer' },
      corrupt: change((turn, at) => (at === 1 ? { ...turn, asked: [...new Set(turn.asked)] } : turn)),
    },
    {
      name: 'a loader that runs is called again',
      law: 'one error',
      history: { constructed: 'two loaders choose each other' },
      corrupt: change((turn, at) => (at === 0 ? { ...turn, asked: ['/guest', '/member', '/member'] } : turn)),
    },
    {
      name: 'a navigation asks twice',
      law: 'one error',
      history: { constructed: 'a pushed route fails' },
      corrupt: change((turn, at) => (at === 3 ? { ...turn, asked: [...turn.asked, ...turn.asked] } : turn)),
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
      'For every history there is always a screen. Only the first one at launch or of a group that was just chosen can be empty, and it is drawn again once, as soon as its component is there.',
    authority,
    limits: 'What the router gives to its screens, at each moment that it gives something.',
  },
  check: turnsOf('a screen', (turn, at, _, owed) => [
    everywhere(turn, owed[at], holes),
    stray(turn, owed[at], holes),
    turn.redrawn,
  ]),
  calibrations: [
    {
      name: 'a rejected push leaves an empty page',
      law: 'a screen',
      history: { constructed: 'a pushed route fails' },
      corrupt: change((turn, at) => (at === 2 ? onTop(turn, visit('/member-a', 1, true)) : turn)),
    },
    {
      name: 'an empty page is given for a moment',
      law: 'a screen',
      history: { constructed: 'a loader opens its own route' },
      corrupt: change((turn, at) =>
        at === 1 ? { ...turn, published: [[visit('/member', 0), visit('/member-a', 1, true)]] } : turn,
      ),
    },
    {
      name: 'a screen that was answered while code went on stays empty at the end of the turn',
      law: 'a screen',
      history: { constructed: 'code goes on in the turn in which the empty screen is answered' },
      corrupt: change((turn, at) => {
        const [front, ...others] = turn.shown.stacks;
        const stacks = [front.map((v, i) => (i ? v : { ...v, empty: true })), ...others];
        return at === 1 ? { ...turn, shown: { ...turn.shown, stacks } } : turn;
      }),
    },
    {
      name: 'the component is there at once but the page is not drawn again',
      law: 'a screen',
      history: { constructed: 'an empty screen has its component at once when it is asked for again' },
      corrupt: change((turn, at, all) => (at === 1 ? { ...turn, drawn: all[0].drawn } : turn)),
    },
    {
      name: 'the page is drawn twice',
      law: 'a screen',
      history: { constructed: 'a loader is slow first and at once later' },
      corrupt: change((turn, at) => (at === 2 ? { ...turn, redrawn: ['/member'] } : turn)),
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
  check: (plan, trace, owed) => {
    const mounts = turnsOf('one mount', (turn, at, _, all) => (all[at].either?.mount ? null : turn.mounts));
    const compared = mounts(plan, trace, owed);
    if (compared !== pass) return compared;
    // In every turn, also where no rule says whether the app is mounted, and after it.
    const most = Math.max(...seen(trace).map((turn) => turn.mounts?.[0] ?? 0));
    return differs('turn', 'never two', most > 1, false) ?? pass;
  },
  calibrations: [
    {
      name: 'it mounts twice',
      law: 'one mount',
      history: { constructed: 'the app mounts when its first route is there' },
      corrupt: change((turn) => (turn.mounts[0] ? { ...turn, mounts: [2, 0] } : turn)),
    },
    {
      name: 'it mounts twice after a turn that no rule decides',
      law: 'never two',
      history: { constructed: 'the empty first screen fails when another one takes its place before the mount' },
      corrupt: change((turn, at, all) => (at === all.length - 1 ? { ...turn, mounts: [2, 0] } : turn)),
    },
    {
      name: 'a start after the mount mounts again',
      law: 'one mount',
      history: { constructed: 'the mount starts again when it is over' },
      corrupt: change((turn, at) => (at ? { ...turn, mounts: [2, 0] } : turn)),
    },
    {
      name: 'a root that its loader ended mounts',
      law: 'one mount',
      history: { constructed: 'the first loader ends the root' },
      corrupt: change((turn, at) => (at ? { ...turn, mounts: [1, 0] } : turn)),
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
    return plan.native && changed && !owed[at].either?.mount
      ? [turn.mounts[0], turn.drawn && groupsIn(turn.drawn)]
      : null;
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
