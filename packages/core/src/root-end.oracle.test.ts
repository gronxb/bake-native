/**
 * This oracle owns what the effects of an app see when its screen closes, checked when `end()` of root-end.js returns
 * and a few turns of the event loop later. It owns root-end.js and the way each renderer disposes of a root.
 *
 * ```ts
 * useEffect(() => { start(); return stop; }) // → `stop` runs once, before the screen is gone
 * useLayoutEffect(() => closeFile) // → before the cleanups of `useEffect`, as when the app removes the page
 * useEffect(() => () => { throw error; }) // → the other cleanups run, and `error` is reported once
 * useEffect(() => () => setOpen(false)) // → no render and no new effect: the page only ends
 * ```
 *
 * Why is it not enough to unmount the page? Octane runs the cleanups of `useEffect` in a microtask after the unmount.
 * The host frees the runtime as soon as the call returns, so that microtask never comes: a draft saved in such a
 * cleanup is lost, and the same page saves it with React. A page that the app removes itself looks right with both,
 * because the runtime lives on. So the time that counts is the return of `end()`, not the end of the work.
 *
 * Three parts make the rule necessary. The roots of a runtime live in one list, in the order in which they were
 * mounted. Each renderer keeps its own effects and decides when to run cleanups. The end may come at any time, also
 * from inside a cleanup, twice, or right after the app set state, because a host does not know what the app is doing.
 *
 * For every effect that has run and was not cleaned up before, its cleanup runs exactly once before `end()` returns.
 * This holds for an effect that ran again after an update, in an open Modal, and in a list row that scrolled away and
 * came back; an effect that the app has removed is not cleaned up again. For every end, the cleanups run in the order
 * of a page that the app removes: all of `useLayoutEffect`, then all of `useEffect`, each from the top of the page to
 * the bottom, the last mounted root first. An app without a framework has its own order inside its root. For every
 * cleanup that throws, the others still run, `end()` itself does not throw, and the error is reported once. For every
 * end, no effect starts, nothing renders and nothing is committed to the screen, even when a cleanup sets state.
 *
 * The model reads the plan only: which effects are left, where they are on the page, and what their cleanups do. The
 * driver mounts real components with the real React and Octane renderers, and with a small app that uses no framework,
 * on core's recording host. Each history opens one or two pages, lets the app do its part, and ends them. A cleanup
 * writes its name, and the driver notes whether `end()` had returned by then.
 *
 * Limits. An effect that has not run yet at the end may or may not run: the frameworks differ, and it has started
 * nothing. Without a reporter, as in a release build, Octane gives only the first error of the layout cleanups and the
 * first of the effect cleanups. A cleanup that never returns, or that queues microtasks without end, holds the end. What a cleanup can still
 * do with a native module, a fetch or a timer belongs to the hosts and is tested there.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { acts, type Effect, type History, hooks, places, renderers, run, runningAtEnd } from '../test/root-end-page.ts';

const effect = (over: Partial<Effect> = {}): Effect => ({
  place: 'view',
  hook: 'effect',
  act: 'nothing',
  past: 'kept',
  ...over,
});
const alone: Effect[][] = places.flatMap((place) =>
  hooks.flatMap((hook) => [
    ...acts.map((act) => [effect({ place, hook, act })]),
    ...(['updated', 'removed'] as const).map((past) => [effect({ place, hook, past })]),
    ...(place === 'row' ? [[effect({ place, hook, past: 'recycled' })]] : []),
  ]),
);
/** Two effects whose places on the page are in the order of the list, the same, and the other way round. */
const spread = [
  ['view', 'view'],
  ['view', 'modal'],
  ['row', 'modal'],
  ['row', 'row'],
] as const;
const together: Effect[][] = spread.flatMap(([first, second]) =>
  acts.flatMap((act) =>
    hooks.flatMap((a) =>
      hooks.map((b) => [effect({ place: first, hook: a, act }), effect({ place: second, hook: b }), effect({ act })]),
    ),
  ),
);
/** Two or three cleanups of one page throw: of the same kind, and of both. */
const bothThrow: Effect[][] = spread.flatMap(([first, second]) =>
  hooks.flatMap((a) =>
    hooks.flatMap((b) =>
      (['nothing', 'throws'] as const).map((act) => [
        effect({ place: first, hook: a, act: 'throws' }),
        effect({ place: second, hook: b, act: 'throws' }),
        effect({ act }),
      ]),
    ),
  ),
);
const twoRoots = acts.flatMap((act) =>
  hooks.flatMap((hook) => [
    [[effect({ hook })], [effect({ hook, act }), effect()]],
    [[effect({ hook, act })], [effect()]],
  ]),
);
/** Every way for an effect to be on the page and to have a past, then every act beside other effects and roots. */
const histories: History[] = renderers.flatMap((renderer) => [
  ...[...alone, ...together].map((effects) => ({
    renderer,
    roots: [effects],
    twice: false,
    waits: false,
    reporter: true,
  })),
  ...twoRoots.flatMap((roots) =>
    [false, true].map((twice) => ({ renderer, roots, twice, waits: false, reporter: true })),
  ),
  // An app without a framework has no update that waits.
  ...(renderer === 'plain'
    ? []
    : [...alone.map((effects) => [effects]), ...twoRoots].map((roots) => ({
        renderer,
        roots,
        twice: false,
        waits: true,
        reporter: true,
      }))),
  ...bothThrow.map((effects) => ({ renderer, roots: [effects], twice: false, waits: false, reporter: true })),
  // A release build has no reporter: every error of these is thrown.
  ...[...[...together, ...bothThrow].map((effects) => [effects]), ...twoRoots]
    .filter((roots) => roots.flat().some(({ act }) => act === 'throws'))
    .map((roots) => ({ renderer, roots, twice: false, waits: false, reporter: false })),
]);

const named = ({ roots }: History) =>
  roots.map((effects, root) =>
    effects.map((e, i) => ({ ...e, name: `${root}.${i}` })).filter((e) => e.past !== 'removed'),
  );
/** The rule for the order: last root first, layout cleanups before effect cleanups, each down the page. */
function inOrder(history: History) {
  const down = <T extends Effect>(list: T[], hook: Effect['hook']) =>
    places.flatMap((place) => list.filter((e) => e.hook === hook && e.place === place));
  return named(history)
    .reverse()
    .flatMap((root) => (history.renderer === 'plain' ? root : [...down(root, 'layout'), ...down(root, 'effect')]));
}

/** The names of the cleanups whose error the app gets, in their order. */
function reported(history: History) {
  const errors = inOrder(history).filter(({ act }) => act === 'throws');
  if (history.reporter || history.renderer !== 'octane') return errors.map(({ name }) => name);
  // The limit of E3: the first of each root and kind.
  const kind = ({ name, hook }: (typeof errors)[number]) => `${name.split('.')[0]} ${hook}`;
  return errors.filter((e, i) => errors.findIndex((other) => kind(other) === kind(e)) === i).map(({ name }) => name);
}

const driver = async (history: History, observe: (checkpoint: string, value: unknown) => void) => {
  const seen = await run(history);
  observe('when end() returned', seen.returned);
  observe('later', seen.late);
  observe('errors', { thrown: seen.thrown, reported: seen.errors });
  observe('page', { started: seen.started, renders: seen.renders, commits: seen.commits });
};
const at = (trace: readonly Observation[], checkpoint: string) =>
  trace.find((observation) => observation.checkpoint === checkpoint)?.value;
const replace = (checkpoint: string, change: (value: any) => unknown) => (trace: readonly Observation[]) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o));
/** The first history of a kind, so that a wrong answer is bound to one where it is wrong. */
const enumerated = (wanted: (history: History) => boolean) => histories.findIndex(wanted);
const octaneEffect = enumerated((h) => h.renderer === 'octane');
/** Three errors, and Octane gives the first of each kind. */
const octaneRelease = enumerated(
  (h) =>
    h.renderer === 'octane' &&
    !h.reporter &&
    h.roots[0].map(({ hook, act }) => `${hook} ${act}`).join() === 'layout throws,effect throws,effect throws',
);
const throwing = enumerated((h) => h.renderer === 'react' && h.roots[0].length > 1 && h.roots[0][0].act === 'throws');

oracleProperty<History, string[]>({
  id: 'E1 once',
  owns: [
    'packages/core/src/root-end.js',
    'packages/octane/src/octane-renderer.js#octaneRenderer',
    'packages/react/src/native-reconciler.js#reactRenderer',
  ],
  law: {
    statement:
      'For every effect that has run and was not cleaned up before the end, its cleanup runs exactly once before end() returns.',
    authority: 'BakeNative #715, layer 2: a screen that closes ends its effects',
    limits: 'Effects that have run. A cleanup that never returns holds the end.',
  },
  histories: { enumerated: histories },
  model: (history) => runningAtEnd(history).flat().sort(),
  driver,
  check: (_, trace, expected) =>
    differs('when end() returned', 'E1 once', [...(at(trace, 'when end() returned') as string[])].sort(), expected) ??
    differs('later', 'E1 once', at(trace, 'later'), []) ??
    pass,
  calibrations: [
    {
      law: 'E1 once',
      name: 'the effect cleanups are left to a microtask',
      history: { enumerated: octaneEffect },
      corrupt: (trace) => replace('later', () => ['0.0'])(replace('when end() returned', () => [])(trace)),
    },
    {
      law: 'E1 once',
      name: 'a cleanup runs twice',
      history: { enumerated: octaneEffect },
      corrupt: replace('when end() returned', () => ['0.0', '0.0']),
    },
  ],
});

oracleProperty<History, string[]>({
  id: 'E2 order',
  owns: [
    'packages/core/src/root-end.js',
    'packages/octane/src/octane-renderer.js#octaneRenderer',
    'packages/react/src/native-reconciler.js#reactRenderer',
  ],
  law: {
    statement:
      'For every end, the cleanups run in the order of a page that the app removes itself, the last mounted root first.',
    authority:
      'React: layout effects are cleaned up before effects, from the parent down; BakeNative #715 for the roots',
    limits: 'An app without a framework has its own order inside its root.',
  },
  histories: { enumerated: histories },
  model: (history) => inOrder(history).map(({ name }) => name),
  driver,
  check: (_, trace, expected) =>
    differs(
      'later',
      'E2 order',
      [...(at(trace, 'when end() returned') as string[]), ...(at(trace, 'later') as string[])],
      expected,
    ) ?? pass,
  calibrations: [
    {
      law: 'E2 order',
      name: 'the first mounted root ends first',
      history: { enumerated: enumerated((h) => h.renderer === 'react' && h.roots.length > 1) },
      corrupt: (trace) =>
        replace('later', () => [])(replace('when end() returned', () => ['0.0', '1.0', '1.1'])(trace)),
    },
  ],
});

oracleProperty<History, { thrown: null; reported: string[] }>({
  id: 'E3 errors',
  owns: [
    'packages/core/src/root-end.js',
    'packages/octane/src/octane-renderer.js#octaneRenderer',
    'packages/react/src/native-reconciler.js#reactRenderer',
  ],
  law: {
    statement:
      'For every cleanup that throws, the other cleanups run, end() does not throw, and the error is reported once.',
    authority: 'BakeNative #715, layer 2: one cleanup that throws does not stop the others',
    limits:
      'What the report looks like belongs to the hosts. Without a reporter, Octane gives only the first error of the layout cleanups and the first of the effect cleanups. Every cleanup still runs.',
  },
  histories: { enumerated: histories },
  model: (history) => ({
    thrown: null,
    reported: reported(history).map((name) => `cleanup ${name}`),
  }),
  driver,
  check: (_, trace, expected) =>
    differs('errors', 'E3 errors', at(trace, 'errors'), expected) ??
    differs(
      'later',
      'E3 errors',
      (at(trace, 'when end() returned') as string[]).length + (at(trace, 'later') as string[]).length,
      runningAtEnd(_).flat().length,
      'the number of cleanups that ran',
    ) ??
    pass,
  calibrations: [
    {
      law: 'E3 errors',
      name: 'the error comes out of end()',
      history: { enumerated: throwing },
      corrupt: replace('errors', (value) => ({ ...value, thrown: 'cleanup 0.0' })),
    },
    {
      law: 'E3 errors',
      name: 'the error is swallowed',
      history: { enumerated: throwing },
      corrupt: replace('errors', () => ({ thrown: null, reported: [] })),
    },
    {
      law: 'E3 errors',
      name: 'Octane gives a later error of the same kind',
      history: { enumerated: octaneRelease },
      corrupt: replace('errors', () => ({ thrown: null, reported: ['cleanup 0.0', 'cleanup 0.2'] })),
    },
    {
      law: 'E3 errors',
      name: 'Octane gives only the first error of all',
      history: { enumerated: octaneRelease },
      corrupt: replace('errors', () => ({ thrown: null, reported: ['cleanup 0.0'] })),
    },
    {
      law: 'E3 errors',
      name: 'a cleanup after an error that is not given out does not run',
      history: { enumerated: octaneRelease },
      corrupt: replace('when end() returned', (names: string[]) => names.slice(0, -1)),
    },
  ],
});

oracleProperty<History, { started: string[]; renders: number; commits: number }>({
  id: 'E4 quiet',
  owns: [
    'packages/core/src/root-end.js',
    'packages/octane/src/octane-renderer.js#octaneRenderer',
    'packages/react/src/native-reconciler.js#reactRenderer',
  ],
  law: {
    statement: 'For every end, no effect starts, nothing renders and nothing is committed to the screen.',
    authority: 'BakeNative #715, layer 2: a cleanup that sets state brings nothing back',
    limits: 'What the host shows while the screen goes away belongs to the host.',
  },
  histories: { enumerated: histories },
  model: () => ({ started: [], renders: 0, commits: 0 }),
  driver,
  check: (_, trace, expected) => differs('page', 'E4 quiet', at(trace, 'page'), expected) ?? pass,
  calibrations: [
    {
      law: 'E4 quiet',
      name: 'the state that a cleanup set is rendered',
      history: { enumerated: enumerated((h) => h.renderer === 'react' && h.roots[0][0].act === 'sets state') },
      corrupt: replace('page', () => ({ started: ['0.0'], renders: 1, commits: 1 })),
    },
  ],
});
