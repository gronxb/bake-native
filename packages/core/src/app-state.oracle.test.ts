/*
 * AppState owes each document its own state and change trace after every
 * lifecycle event. This checks the root lifetime and global binding.
 *
 * useAppState().currentState // → 'background' when this root hides
 * state.addEventListener('change', fn) // → one call per change until removal or disposal
 * AppState.currentState // → the same state before and after mounting the app
 * AppState.addEventListener('change', fn) // → E_ROOT_CONTEXT in an embedding
 *
 * Can the old subscription fire after a host reuses its view? A generation
 * ends with the document. Subscribe before mount, hide, dispose, remount,
 * then deliver another event to the old generation.
 *
 * W4 lifecycle contract (built-in APIs and brownfield guides):
 * For every root, visible/active means active, hidden/background means
 * background and inactive means inactive. Other payloads leave it alone.
 * A visible pause and resume change AppState without a visibilitychange.
 * For every subscription, only transitions while registered reach it once.
 * For every disposed generation, no listener survives or fires again.
 * For every pair of roots, a change belongs only to its recipient.
 * For every embedding without a unique app root, both global operations
 * throw E_ROOT_CONTEXT synchronously, directing embedded screens to
 * useAppState() and standalone hosts to set isAppRoot before bundle load.
 * For every single-root app, global AppState and that root's useAppState()
 * report identical state and change traces.
 *
 * Enumerate event pairs and independent subscription lifetimes. Project
 * each root's input history onto the contract table, then compare reads and
 * callbacks. Renderer wiring and OS event sources have separate tests.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { createAppStateBinding } from './app-state-binding.js';
import { createRootRegistry } from './root-lifetime.js';
import { installVisibility } from './visibility.js';
import type { AppStateStatic } from './platform.js';

const authority = 'W4 AppState A1–A6, reference/built-in-apis and guides/brownfield';
const table = new Map([
  ['hidden', 'background'],
  ['visible', 'active'],
  ['inactive', 'inactive'],
  ['background', 'background'],
  ['active', 'active'],
]);
const events = [...table.keys(), 'unknown', 'extension', 'toString', ''];
const pairs = events.flatMap((a) => events.map((b) => [a, b]));
function states(events: string[], first = 'active') {
  const result = [first];
  for (const e of events) result.push(table.get(e) ?? result.at(-1)!);
  return result;
}
function check(law: string) {
  return (_: unknown, trace: readonly Observation[], expected: unknown) =>
    differs('result', law, trace[0]?.value, expected) ?? pass;
}
function wrong(law: string, name: string, value: unknown, enumerated = 0) {
  return {
    law,
    name,
    history: { enumerated },
    corrupt: (trace: readonly Observation[]) => trace.map((o) => ({ ...o, value })),
  };
}
function record(observe: (key: string, value: unknown) => void, run: () => unknown) {
  try {
    observe('result', run());
  } catch (e) {
    observe('result', String(e));
  }
}

oracleProperty<string[], unknown>({
  id: 'A1',
  owns: ['packages/core/src/root-lifetime.js'],
  law: {
    statement:
      'For every root, visible and active map to active, hidden and background to background, inactive to inactive, and unrelated payloads preserve state.',
    authority,
    limits: 'All event pairs including unrelated strings.',
  },
  histories: pairs,
  model: (events) => states(events),
  driver(events, observe) {
    record(observe, () => {
      const root = registry().mount();
      return [
        root.appState.currentState,
        ...events.map((e) => {
          root.dispatch(e);
          return root.appState.currentState;
        }),
      ];
    });
  },
  check: check('A1'),
  calibrations: [wrong('A1', 'hidden stays active', ['active', 'active', 'active'])],
});

// A pause can end in a resume without the page ever becoming hidden.
oracleProperty<string[], unknown>({
  id: 'A1 visible interruptions',
  owns: ['packages/core/src/root-lifetime.js', 'packages/core/src/app-state-binding.js'],
  law: {
    statement: 'For every visible pause and resume, AppState follows the interruption while the page stays visible.',
    authority,
    limits: 'Native host events, including repeated notifications. Host callbacks are tested on each platform.',
  },
  histories: [
    ['inactive', 'active'],
    ['inactive', 'inactive', 'active'],
    ['inactive', 'active', 'active'],
    ['inactive', 'active', 'inactive', 'active'],
  ],
  model(events) {
    const reads = states(events);
    return [reads, changes(reads), reads.map(() => 'visible'), []];
  },
  driver(events, observe) {
    record(observe, () => {
      const listeners = new Map<string, Set<(state: string) => void>>();
      const env = { __bakeHostListeners: listeners };
      const page = installVisibility(env, listeners);
      const root = createAppStateBinding(env, () => {}).mountRootLifetime();
      const reads = [root.appState.currentState],
        visibility = [page.visibilityState];
      const notifications: string[] = [],
        pageChanges: string[] = [];
      listen(root.appState, notifications);
      page.addEventListener('visibilitychange', () => pageChanges.push(page.visibilityState));
      for (const state of events) {
        for (const handler of listeners.get('__bakeAppState') ?? []) handler(state);
        reads.push(root.appState.currentState);
        visibility.push(page.visibilityState);
      }
      root.dispose();
      return [reads, notifications, visibility, pageChanges];
    });
  },
  check: check('A1'),
  calibrations: [
    wrong('A1', 'empty pause handler', [['active', 'active', 'active'], [], ['visible', 'visible', 'visible'], []]),
  ],
});

function registry(allowed = true, initial = 'active', errors: unknown[] = []) {
  return createRootRegistry(
    () => allowed,
    initial,
    (e: unknown) => errors.push(e),
  );
}
function listen(api: AppStateStatic, trace: string[]) {
  return api.addEventListener('change', (s) => trace.push(s));
}
function changes(values: string[]) {
  return values.filter((v, i) => i > 0 && values[i - 1] !== v);
}

// The first handler removes the second or ends the root during delivery.
// Re-registering a callback after removal must not revive the old subscription.
const modes = ['keep', 'remove', 'dispose', 'throw', 'replace', 'invalid event', 'invalid handler'];
oracleProperty<string[], unknown>({
  id: 'A2',
  owns: ['packages/core/src/root-lifetime.js'],
  law: {
    statement:
      'For every subscription, deliver each change once while registered, respecting removals even during delivery.',
    authority,
    limits: 'Two handlers, duplicates, stale removal, cancellation and a throwing listener.',
  },
  histories: modes.flatMap((mode) => events.map((event) => [mode, event])),
  model([mode, event]) {
    const all = changes(states(['hidden', 'hidden', event, 'visible']));
    const second = mode === 'keep' || mode === 'throw' ? all : mode === 'replace' ? all.slice(1) : [];
    return [mode === 'dispose' ? all.slice(0, 1) : all, second, mode === 'throw' ? all.map(() => 'failed') : [], 0];
  },
  driver([mode, event], observe) {
    record(observe, () => {
      const errors: unknown[] = [],
        a: string[] = [],
        b: string[] = [];
      const root = registry(true, 'active', errors).mount();
      const api: AppStateStatic = root.appState;
      const callback = (s: string) => b.push(s);
      let second: { remove(): void };
      let replacement: { remove(): void } | undefined;
      const first = api.addEventListener('change', (s) => {
        a.push(s);
        if (mode === 'throw') throw 'failed';
        if (mode === 'dispose') root.dispose();
        if (mode === 'remove' || mode === 'replace') second.remove();
        if (mode === 'replace' && !replacement) replacement = api.addEventListener('change', callback);
      });
      second = root.appState.addEventListener(
        mode === 'invalid event' ? 'focus' : 'change',
        mode === 'invalid handler' ? null : callback,
      );
      if (!mode.startsWith('invalid')) api.addEventListener('change', callback);
      for (const e of ['hidden', 'hidden', event, 'visible']) root.dispatch(e);
      first.remove();
      second.remove();
      replacement?.remove();
      root.dispatch('hidden');
      return [a, b, errors, root.listenerCount];
    });
  },
  check: check('A2'),
  calibrations: [
    wrong('A2', 'duplicate hidden', [['background', 'background', 'active'], ['background', 'active'], [], 0]),
  ],
});

oracleProperty<string, unknown>({
  id: 'A3',
  work: { ratio: 1 },
  owns: ['packages/core/src/root-lifetime.js', 'packages/core/src/app-state-binding.js'],
  law: {
    statement:
      'For every disposed generation, all listeners are released and no later event or subscription can reach it.',
    authority,
    limits: 'One remount and delayed events from each generation.',
  },
  histories: events,
  model: (event) => [true, false, true, 0, [], states([event]).at(-1), ['background'], 'background', 'active'],
  driver(event, observe) {
    record(observe, () => {
      const env = { __bakeHostListeners: new Map<string, Set<(s: string) => void>>() };
      const binding = createAppStateBinding(env, () => {});
      const old = binding.mountRootLifetime(),
        seen: string[] = [],
        fresh: string[] = [];
      listen(old.appState, seen);
      old.dispatch(event);
      seen.length = 0;
      old.dispose();
      const next = binding.mountRootLifetime();
      listen(next.appState, fresh);
      old.dispose();
      listen(old.appState, seen);
      old.dispatch('hidden');
      old.dispatch('visible');
      for (const send of env.__bakeHostListeners.get('__bakeVisibility')!) send('hidden');
      const read = binding.AppState.currentState;
      const wasLive = next.live;
      next.dispose();
      return [
        old !== next,
        old.live,
        wasLive,
        old.listenerCount,
        seen,
        old.appState.currentState,
        fresh,
        read,
        binding.AppState.currentState,
      ];
    });
  },
  check: check('A3'),
  calibrations: [
    wrong('A3', 'retained callback', [
      true,
      false,
      true,
      1,
      ['active'],
      'background',
      ['background'],
      'background',
      'active',
    ]),
  ],
});

oracleProperty<string[], unknown>({
  id: 'A4',
  owns: ['packages/core/src/root-lifetime.js'],
  law: {
    statement: 'For every pair of roots, only the recipient observes a lifecycle event.',
    authority,
    limits: 'Two roots in one runtime with interleaved events and independent disposal.',
  },
  histories: pairs,
  model: ([x, y]) => [
    states([x, 'visible']).slice(1),
    states([y]).at(-1),
    changes(states([x, 'visible'])),
    changes(states([y])),
  ],
  driver([x, y], observe) {
    record(observe, () => {
      const roots = registry(false),
        a = roots.mount(),
        b = roots.mount();
      const left: string[] = [],
        right: string[] = [];
      listen(a.appState, left);
      listen(b.appState, right);
      a.dispatch(x);
      b.dispatch(y);
      const first = a.appState.currentState;
      b.dispose();
      a.dispatch('visible');
      return [[first, a.appState.currentState], b.appState.currentState, left, right];
    });
  },
  check: check('A4'),
  calibrations: [
    wrong(
      'A4',
      'sibling also hides',
      [['background', 'active'], 'background', ['background', 'active'], ['background']],
      1,
    ),
  ],
});

function attempt(fn: () => unknown) {
  try {
    return fn();
  } catch (e) {
    return {
      code: e.code,
      namesError: e.message.includes('E_ROOT_CONTEXT'),
      embedded: e.message.includes('useAppState() in embedded screens'),
      standalone: e.message.includes('standalone app, set rootView.isAppRoot = true before loading the bundle'),
    };
  }
}
// Corrupt one rejected operation while preserving the rest of the history.
function missingGuidance(fix: 'embedded' | 'standalone', operation: number) {
  return {
    law: 'A5',
    name: 'missing ' + fix + ' guidance',
    history: { enumerated: 0 },
    corrupt: (trace: readonly Observation[]) =>
      trace.map((entry) => {
        const value = structuredClone(entry.value) as Record<string, unknown>[][];
        value[2][operation][fix] = false;
        return { ...entry, value };
      }),
  };
}
oracleProperty<boolean[], unknown>({
  id: 'A5',
  owns: ['packages/core/src/root-lifetime.js', 'packages/core/src/app-state-binding.js'],
  law: {
    statement:
      'For every embedding without a unique app root, global reads and subscriptions synchronously throw E_ROOT_CONTEXT explaining useAppState() for embedded screens and rootView.isAppRoot = true before bundle load for standalone apps.',
    authority,
    limits: 'Before mount, one through three roots, external host role changes and both disposal orders.',
  },
  histories: [true, false].flatMap((app) => [true, false].map((first) => [app, first])),
  model([app, first]) {
    const error = { code: 'E_ROOT_CONTEXT', namesError: true, embedded: true, standalone: true },
      blocked = [error, error],
      ok = ['active', 'subscribed'];
    return [app ? ok : blocked, app ? ok : blocked, blocked, blocked, blocked, app && !first ? ok : blocked, blocked];
  },
  driver([app, first], observe) {
    record(observe, () => {
      const env = { __bakeHasAppRoot: app };
      const { AppState: api, mountRootLifetime: mount } = createAppStateBinding(env, () => {});
      const probe = () => [
        attempt(() => api.currentState),
        attempt(() => {
          api.addEventListener('change', () => {}).remove();
          return 'subscribed';
        }),
      ];
      const results = [probe()];
      const a = mount();
      results.push(probe());
      const b = mount();
      results.push(probe());
      const c = mount();
      results.push(probe());
      c.dispose();
      results.push(probe());
      (first ? a : b).dispose();
      results.push(probe());
      env.__bakeHasAppRoot = false;
      results.push(probe());
      return results;
    });
  },
  check: check('A5'),
  calibrations: [
    wrong('A5', 'ambiguous read succeeds', Array(7).fill(['active', 'subscribed'])),
    missingGuidance('embedded', 0),
    missingGuidance('standalone', 1),
  ],
});

oracleProperty<string[], unknown>({
  id: 'A6',
  work: { ratio: 1 },
  owns: ['packages/core/src/root-lifetime.js', 'packages/core/src/app-state-binding.js'],
  law: {
    statement:
      "For every single-root app, global AppState and that root's useAppState() report identical state and change traces.",
    authority,
    limits: 'Both initial visibility states, a subscription before mount and every event pair.',
  },
  histories: ['native', 'hidden', 'visible'].flatMap((source) => pairs.map((pair) => [source, ...pair])),
  model([source, ...events]) {
    const first = source === 'hidden' ? 'background' : 'active';
    const reads = states(events, first);
    return [first, reads, reads, changes(reads), changes(reads), 0, 0, 'E_ROOT_CONTEXT'];
  },
  driver([source, ...events], observe) {
    record(observe, () => {
      const callbacks = new Set<() => void>();
      const page = {
        visibilityState: source,
        addEventListener(name: string, fn: () => void) {
          if (name === 'visibilitychange') callbacks.add(fn);
        },
        removeEventListener(name: string, fn: () => void) {
          if (name === 'visibilitychange') callbacks.delete(fn);
        },
      };
      const listeners = new Map<string, Set<(value: string) => void>>([['__bakeAppState', new Set()]]);
      const web = source !== 'native';
      const env = { document: web ? page : undefined, __bakeHostListeners: listeners };
      const { AppState: api, documentRoot, mountRootLifetime } = createAppStateBinding(env, () => {});
      const before = api.currentState,
        globalTrace: string[] = [],
        localTrace: string[] = [];
      listen(api, globalTrace);
      const root = web ? documentRoot() : mountRootLifetime(),
        local = root.appState;
      listen(local, localTrace);
      const globalReads = [api.currentState],
        localReads = [local.currentState];
      for (const event of events) {
        if (web) {
          page.visibilityState = event;
          for (const fn of callbacks) fn();
        } else {
          const key = event === 'hidden' || event === 'visible' ? '__bakeVisibility' : '__bakeAppState';
          for (const fn of listeners.get(key) ?? []) fn(event);
        }
        globalReads.push(api.currentState);
        localReads.push(local.currentState);
      }
      const other = mountRootLifetime();
      let code = '';
      try {
        code = api.currentState;
      } catch (error) {
        code = error.code;
      }
      other.dispose();
      root.dispose();
      return [
        before,
        globalReads,
        localReads,
        globalTrace,
        localTrace,
        callbacks.size,
        [...listeners.values()].reduce((n, set) => n + set.size, 0),
        code,
      ];
    });
  },
  check: check('A6'),
  calibrations: [
    wrong('A6', 'global diverges after the root hides', [
      'active',
      ['active', 'active', 'active'],
      ['active', 'background', 'background'],
      [],
      ['background'],
      0,
      0,
      'E_ROOT_CONTEXT',
    ]),
  ],
});
