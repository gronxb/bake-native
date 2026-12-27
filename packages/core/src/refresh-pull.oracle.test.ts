/*
This oracle owns when a `ScrollView` or `List` with `onRefresh` asks the app to refresh, and when its spinner shows.
It checks the functions of refresh-pull.js that the web and core call. The same rows, as data, are in
docs/design/pull-to-refresh/cases.json for the hosts in Kotlin and Swift.

```ts
<ScrollView onRefresh={load} /> // → load() once, when the finger lets go after 128 px down from the top edge
// → never, when the touch began below the top edge
// → the spinner goes when load() returns and `refreshing` is false
<ScrollView refreshing /> // → a spinner, with no pull and no event
```

Why does a spinner go away although the app is still loading? `onRefresh={async () => { await x; setRefreshing(true) }}`
returns before it says that it loads. Core answers every event with the value of `refreshing` right after the updates of
the handler, so the spinner goes here, and comes back when the app sets the prop. Without that answer, an app that does
not set the prop at all would have a spinner that never goes.

Three parts decide everything. The pull is one touch that began while the box was at the top edge that the reader sees
and first moved more down than sideways. The event waits from the end of a pull that is far enough until core writes
`refreshing`. That write is the answer: the host cannot tell it from a commit, and need not.

For every pull there is at most one event, and none while `refreshing` is true or `onRefresh` is missing. A pull that
sees either of them in between is over, also when it goes back: the finger must come down again. For every moment without
a finger on the glass, the spinner shows only while `refreshing` is true or an event waits; the closing animation does
not count. During a pull it goes half as far as the finger, and stops at the start when the finger goes back. For every
event there is exactly one answer, also when the handler throws, and it is what the handler set before it returned. For
every touch that did not begin as a pull nothing of this happens, wherever the scroll arrives. Of vertical scrollers
inside one another, the innermost with `onRefresh` gets the pull, if it and all inside it are at their top.

The model keeps no states. It has the list of what happened, and looks back for each answer: at the touch, at what the
props were since then, and at the first write after an event. The driver sees the spinner and the event after each step.
The histories put a write, a missing handler or a removal at every place of a touch, and touches while an event waits.

The host decides what a first move is (its touch slop) and which scroller is vertical. Where the system owns the pull
(iOS), the event goes while the finger is still down; those rows are in the case file only. The spinner's place and its
words for a screen reader are checked on the page; only the line at which it stands is here.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import * as pull from './refresh-pull.js';
import { expected, fingerSince, run, type Plan, type Seen, type Step } from '../test/refresh-pull-oracle.ts';

const authority = 'docs/design/pull-to-refresh/cases.json, rows 1 to 17 and c';

const px = fc.oneof(fc.integer({ min: -400, max: 400 }), fc.constantFrom(0, 1, 127, 128, 129));
const move = fc.tuple(fc.constant('move' as const), px, px);
const straight = fc.tuple(fc.constant('move' as const), fc.constant(0), px);
const prop = fc.oneof(
  fc.tuple(fc.constant('refreshing' as const), fc.boolean()),
  fc.tuple(fc.constant('onRefresh' as const), fc.boolean()),
);
type Touch = { above: number; during: Step[]; end: 'up' | 'cancel' };
type History = { onRefresh: boolean; refreshing: boolean; parts: (Touch | Step)[] };
const touch: fc.Arbitrary<Touch> = fc.record({
  above: fc.oneof(fc.constant(0), fc.integer({ min: -50, max: 300 })),
  during: fc.array(fc.oneof({ weight: 3, arbitrary: straight }, move, prop), { maxLength: 5 }),
  end: fc.constantFrom('up' as const, 'cancel' as const),
});
const part = fc.oneof(
  { weight: 4, arbitrary: touch },
  { weight: 3, arbitrary: prop },
  fc.tuple(fc.constant('removed' as const)),
);
const arbitrary: fc.Arbitrary<History> = fc.record({
  onRefresh: fc.boolean(),
  refreshing: fc.boolean(),
  parts: fc.array(part, { maxLength: 8 }),
});
const resolve = ({ onRefresh, refreshing, parts }: History): Plan => ({
  onRefresh,
  refreshing,
  steps: parts.flatMap((p): Step[] => (Array.isArray(p) ? [p] : [['touch', p.above], ...p.during, [p.end]])),
});

const down = (y: number, x = 0): Step => ['move', x, y];
const loads = (value: boolean): Step => ['refreshing', value];
const has = (value: boolean): Step => ['onRefresh', value];
const finger = (during: Step[], end: 'up' | 'cancel' = 'up', above = 0): Touch => ({ above, during, end });
/** The parts first, then up to four of the generated ones. */
const before =
  (parts: (Touch | Step)[], onRefresh = true, refreshing = false) =>
  (base: History): History => ({ onRefresh, refreshing, parts: [...parts, ...base.parts.slice(0, 4)] });
const constructed = [
  { name: 'just far enough', enters: ['event'], build: before([finger([down(128)])]) },
  { name: 'one pixel too short', enters: ['too short'], build: before([finger([down(127)])]) },
  { name: 'far, then back', enters: ['too short'], build: before([finger([down(300), down(-40), down(60)])]) },
  { name: 'cancelled when far', enters: ['cancelled'], build: before([finger([down(300)], 'cancel')]) },
  { name: 'arrives at the top', enters: ['below the top'], build: before([finger([down(20), down(400)], 'up', 50)]) },
  { name: 'sideways first', enters: ['no pull first'], build: before([finger([down(20, 20), down(400, 20)])]) },
  { name: 'up first', enters: ['no pull first'], build: before([finger([down(0), down(-5), down(400)])]) },
  { name: 'a move of nothing first', enters: ['event'], build: before([finger([down(0), down(200)])]) },
  { name: 'a pull while it waits', enters: ['waits'], build: before([finger([down(200)]), finger([down(200)])]) },
  {
    name: 'the answer comes during the next touch',
    enters: ['waits'],
    build: before([finger([down(200)]), finger([down(50), loads(false), down(200)])]),
  },
  {
    name: 'two pulls, two events',
    enters: ['event'],
    build: before([finger([down(200)]), loads(false), finger([down(200)])]),
  },
  { name: 'a pull while it loads', enters: ['loads'], build: before([finger([down(200)]), loads(false)], true, true) },
  {
    name: 'true and false with the finger down',
    enters: ['over'],
    build: before([finger([down(50), loads(true), loads(false), down(300)])]),
  },
  {
    name: 'false is written during a pull',
    enters: ['event'],
    build: before([finger([down(50), loads(false), down(300)])]),
  },
  {
    name: 'onRefresh goes and comes back during a pull',
    enters: ['over'],
    build: before([finger([down(50), has(false), has(true), down(300)])]),
  },
  { name: 'no onRefresh', enters: ['no onRefresh'], build: before([finger([down(300)])], false) },
  {
    name: 'onRefresh comes during the touch',
    enters: ['no onRefresh'],
    build: before([finger([down(50), has(true), down(300)])], false),
  },
  { name: 'onRefresh goes while it loads', enters: ['loads alone'], build: before([loads(true), has(false)]) },
  {
    name: 'removed while it waits',
    enters: ['late answer'],
    build: before([finger([down(200)]), ['removed'], loads(true)]),
  },
];

/** The touches of a plan, each as [its first step, its last step]. */
const touches = ({ steps }: Plan) =>
  steps.flatMap(([what], at) =>
    what === 'touch' ? [[at, at + steps.slice(at).findIndex(([w]) => w === 'up' || w === 'cancel')]] : [],
  );
function* reached(plan: Plan, _: unknown, owed: Seen[]) {
  const { steps } = plan;
  const wrote = (name: string, at: number) =>
    (steps
      .slice(0, at)
      .filter(([w]) => w === name)
      .at(-1)?.[1] as boolean) ?? plan[name as 'onRefresh'];
  if (owed.some((o) => o.sends)) yield 'event';
  if (steps.some(([w], at) => w === 'refreshing' && steps.slice(0, at).some(([x]) => x === 'removed')))
    yield 'late answer';
  if (owed.some((o, at) => o.shows === 'loads' && !wrote('onRefresh', at + 1))) yield 'loads alone';
  for (const [first, last] of touches(plan)) {
    const y = (at: number) => (steps[at][0] === 'move' ? (steps[at][2] as number) : 0);
    const all = Array.from({ length: last - first }, (_, i) => first + i);
    const far = all.some((at) => y(at) >= 128);
    const pulled = all.some((at) => typeof owed[at].shows === 'number' && (owed[at].shows as number) > 0);
    if (owed[first].shows === 'waits' && far) yield 'waits';
    if (owed[first].shows === 'loads' && far) yield 'loads';
    if (!wrote('onRefresh', first) && far) yield 'no onRefresh';
    if ((steps[first][1] as number) > 0 && far) yield 'below the top';
    if (steps[first][1] === 0 && owed[first].shows === 0 && wrote('onRefresh', first) && far && !pulled)
      yield 'no pull first';
    if (pulled && steps[last][0] === 'cancel' && far) yield 'cancelled';
    if (pulled && steps[last][0] === 'up' && !owed[last].sends) yield far && y(last - 1) >= 128 ? 'over' : 'too short';
  }
}
const histories = {
  arbitrary,
  states: [...new Set(constructed.flatMap((c) => c.enters))],
  runs: 100,
  fixedSeeds: [20261226],
  constructed,
};

const seen = (trace: readonly Observation[]) => trace.map((o) => o.value as Seen);
const drive = (plan: Plan, observe: (checkpoint: string, value: unknown) => void) => {
  for (const step of run(plan)) observe('step', step);
};
/** Compares the steps that `mine` picks, each as [step, what the code did]. */
const steps =
  (law: string, mine: (plan: Plan, at: number) => boolean, what: (s: Seen) => unknown = (s) => [s.shows, s.sends]) =>
  (plan: Plan, trace: readonly Observation[], owed: Seen[]) => {
    const pick = (list: Seen[]) => list.flatMap((s, at) => (mine(plan, at) ? [[at, what(s)]] : []));
    return differs('step', law, pick(seen(trace)), pick(owed.slice(0, trace.length))) ?? pass;
  };
const change = (f: (s: Seen, at: number, all: Seen[]) => Seen) => (trace: readonly Observation[]) => {
  const all = seen(trace);
  return trace.map((o, at) => ({ ...o, value: f(all[at], at, all) }));
};
/** Whether the touch that is, or was just, down at step `at` is a pull by its beginning. */
const beganAsPull = ({ steps: list }: Plan, at: number) => {
  const since = Math.max(fingerSince(list, at), fingerSince(list, at - 1));
  const first = list.slice(since, at + 1).find((s) => s[0] === 'move' && (s[1] !== 0 || s[2] !== 0));
  return (
    since >= 0 && (list[since][1] as number) <= 0 && !!first && (first[2] as number) > Math.abs(first[1] as number)
  );
};

oracleProperty<History, Seen[], Plan>({
  id: 'refresh-one-event',
  owns: [
    'packages/core/src/refresh-pull.js#release',
    'packages/core/src/refresh-pull.js#cancel',
    'packages/core/src/refresh-pull.js#setRefreshing',
    'packages/core/src/refresh-pull.js#setOnRefresh',
  ],
  law: {
    statement:
      'For every history, each pull sends at most one event, when the finger lets go after 128 px or more, and none while `refreshing` is true or `onRefresh` is missing.',
    authority,
    limits: 'One scroller. The host that lets the system choose the moment (iOS) is not covered.',
  },
  histories,
  resolve,
  model: expected,
  reached,
  driver: drive,
  check: steps(
    'one event',
    () => true,
    (s) => s.sends,
  ),
  calibrations: [
    {
      name: 'two events for one pull',
      law: 'one event',
      history: { constructed: 'just far enough' },
      corrupt: change((s) => ({ ...s, sends: s.sends * 2 })),
    },
  ],
});

oracleProperty<History, Seen[], Plan>({
  id: 'refresh-spinner-alone',
  owns: ['packages/core/src/refresh-pull.js#shows', 'packages/core/src/refresh-pull.js#createRefresh'],
  law: {
    statement:
      'For every history, the spinner shows without a finger on the glass only while `refreshing` is true or an event waits for its answer.',
    authority,
    limits: 'The state. The animation that takes the spinner away is not covered.',
  },
  histories,
  resolve,
  model: expected,
  reached,
  driver: drive,
  check: steps(
    'no finger',
    (plan, at) => fingerSince(plan.steps, at) < 0,
    (s) => s.shows,
  ),
  calibrations: [
    {
      name: 'no answer when nothing changed',
      law: 'no finger',
      history: { constructed: 'two pulls, two events' },
      corrupt: change((s, at, all) => (all[at - 1]?.shows === 'waits' && s.shows === 0 ? { ...s, shows: 'waits' } : s)),
    },
  ],
});

oracleProperty<History, Seen[], Plan>({
  id: 'refresh-spinner-follows',
  owns: ['packages/core/src/refresh-pull.js#move', 'packages/core/src/refresh-pull.js#shows'],
  law: {
    statement:
      'For every pull, the spinner is half as far down as the finger, at 0 when the finger is back at the start or above, and gone for the rest of the touch once `refreshing` was true or `onRefresh` was missing.',
    authority: authority + '; decision 3 of the table: finger back at the start',
    limits: 'The distance that the host is told. How the host draws it is not covered.',
  },
  histories,
  resolve,
  model: expected,
  reached,
  driver: drive,
  check: steps(
    'follows',
    (plan, at) => fingerSince(plan.steps, at) >= 0 && beganAsPull(plan, at),
    (s) => s.shows,
  ),
  calibrations: [
    {
      name: 'the spinner goes above the edge',
      law: 'follows',
      history: { constructed: 'far, then back' },
      corrupt: change((s, at) => (at === 2 ? { ...s, shows: -20 } : s)),
    },
  ],
});

oracleProperty<History, Seen[], Plan>({
  id: 'refresh-no-pull',
  owns: ['packages/core/src/refresh-pull.js#touch', 'packages/core/src/refresh-pull.js#move'],
  law: {
    statement:
      'For every touch that did not begin as a pull, there is no event and no spinner of a pull, wherever the scroll arrives.',
    authority,
    limits:
      'What is above the top edge is read when the finger comes down. The page test covers how the host reads it.',
  },
  histories,
  resolve,
  model: expected,
  reached,
  driver: drive,
  check: steps(
    'no pull',
    (plan, at) => Math.max(fingerSince(plan.steps, at), fingerSince(plan.steps, at - 1)) >= 0 && !beganAsPull(plan, at),
  ),
  calibrations: [
    {
      name: 'a scroll becomes a pull when it arrives at the top',
      law: 'no pull',
      history: { constructed: 'arrives at the top' },
      driver(history, observe) {
        const plan = { ...history, steps: [...history.steps] };
        const at = plan.steps.findIndex(([what]) => what === 'touch');
        plan.steps[at] = ['touch', 0];
        drive(plan, observe);
      },
    },
  ],
});

type Scroller = { above: number; onRefresh: boolean };
const scrollers = [-10, 0, 1].flatMap((above) => [true, false].map((onRefresh): Scroller => ({ above, onRefresh })));
const chains = [0, 1, 2, 3].flatMap((n) =>
  Array.from({ length: n }).reduce<Scroller[][]>((list) => list.flatMap((c) => scrollers.map((s) => [...c, s])), [[]]),
);
oracleProperty<Scroller[], number | null>({
  id: 'refresh-inner-first',
  owns: ['packages/core/src/refresh-pull.js#pullOwner'],
  law: {
    statement:
      'For every touch on vertical scrollers inside one another, the innermost one with `onRefresh` gets the pull, and only when it and every one inside it are at their top edge.',
    authority: 'docs/design/pull-to-refresh/cases.json, rows a and b; CSS Overscroll Behavior 1, scroll chaining',
    limits: 'Up to three scrollers, from the inner one outwards. The host leaves out the horizontal ones.',
  },
  histories: chains,
  model(chain) {
    const answers = chain.map((s) => s.onRefresh).indexOf(true);
    return chain.slice(0, answers + 1).every((s) => s.above <= 0) && answers >= 0 ? answers : null;
  },
  driver(chain, observe) {
    const owner = pull.pullOwner(chain) as unknown as Scroller | null;
    // Nobody is `null`, and no other empty value.
    observe('owner', owner === null ? null : chain.indexOf(owner));
  },
  check: (_, trace, owner) => differs('owner', 'inner first', trace[0]?.value, owner) ?? pass,
  calibrations: [
    {
      name: 'the outer one answers for an inner one that is not at its top',
      law: 'inner first',
      history: {
        enumerated: chains.findIndex(
          (c) => c.length === 2 && c[0].above === 1 && c[1].above === 0 && !c[0].onRefresh && c[1].onRefresh,
        ),
      },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: 1 })),
    },
  ],
});

type Place = { boxTop: number; coveredTo: number };
oracleProperty<Place, number>({
  id: 'refresh-spinner-place',
  owns: ['packages/core/src/refresh-pull.js#spinnerTop'],
  law: {
    statement:
      'For every box, the spinner stands at the first line of the box that no bar and no safe area covers, and at the top of the box when nothing covers it.',
    authority: 'docs/design/pull-to-refresh/cases.json, row e',
    limits: 'A cover from the top of the page, in whole pixels. How the host measures it is not covered.',
  },
  histories: [0, 1, 40, 120].flatMap((boxTop) =>
    [0, 1, 39, 40, 41, 96, 121].map((coveredTo) => ({ boxTop, coveredTo })),
  ),
  model({ boxTop, coveredTo }) {
    let line = 0;
    while (boxTop + line < coveredTo) line++;
    return line;
  },
  driver: ({ boxTop, coveredTo }, observe) => observe('line', pull.spinnerTop(boxTop, coveredTo)),
  check: (_, trace, line) => differs('line', 'below the cover', trace[0]?.value, line) ?? pass,
  calibrations: [
    {
      name: 'the spinner stands behind the bar',
      law: 'below the cover',
      history: { enumerated: 5 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: 0 })),
    },
  ],
});

/** A handler: what it sets before it returns, whether it throws then, and what it sets later. */
type Handler = { sets: boolean[]; throws: boolean; later: boolean[]; removes: boolean };
const handlers = [[], [true], [false], [true, false], [false, true]].flatMap((sets) =>
  [false, true].flatMap((throws) =>
    [[], [true]].flatMap((later) => [false, true].map((removes): Handler => ({ sets, throws, later, removes }))),
  ),
);
/** An app whose renderer commits at the end of the event, as React and Octane do. */
function app(
  { sets, throws, later, removes }: Handler,
  observe: (checkpoint: string, value: unknown) => void,
  late = false,
) {
  let next = false;
  let refreshing: boolean | null = false;
  const commit = () => void (refreshing = removes ? null : next);
  const event = () => {
    try {
      for (const value of sets) next = value;
      if (throws) throw new Error('from the handler');
    } finally {
      if (!late) commit();
    }
  };
  const answers: unknown[] = [];
  let error = null;
  try {
    pull.answerRefresh(
      event,
      () => refreshing,
      (value: boolean) => answers.push(value),
    );
  } catch (e) {
    error = String(e);
  }
  for (const value of later) next = value;
  commit();
  observe('answers', answers);
  observe('error', error);
}
oracleProperty<Handler, { answers: boolean[]; error: string | null }>({
  id: 'refresh-one-answer',
  owns: ['packages/core/src/refresh-pull.js#answerRefresh'],
  law: {
    statement:
      'For every event there is exactly one answer, and it equals `refreshing` after the updates made before the handler returned. An error of the handler goes on to the caller. A scroller that the handler removed gets no answer.',
    authority: authority + ', "Which commit counts"',
    limits: 'The commit at the end of the event belongs to each renderer and is checked there.',
  },
  histories: handlers,
  model: ({ sets, throws, removes }) => ({
    answers: removes ? [] : [sets.at(-1) ?? false],
    error: throws ? 'Error: from the handler' : null,
  }),
  driver: (handler, observe) => app(handler, observe),
  check: (_, trace, owed) =>
    differs('answers', 'one answer', trace.find((o) => o.checkpoint === 'answers')?.value, owed.answers) ??
    differs('error', 'one answer', trace.find((o) => o.checkpoint === 'error')?.value, owed.error) ??
    pass,
  calibrations: [
    {
      name: 'no answer when nothing changed',
      law: 'one answer',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'answers' ? { ...o, value: [] } : o)),
    },
    {
      name: 'the answer is read before the commit',
      law: 'one answer',
      history: { enumerated: handlers.findIndex((h) => h.sets.length === 1 && h.sets[0] && !h.throws && !h.removes) },
      driver: (handler, observe) => app(handler, observe, true),
    },
  ],
});
