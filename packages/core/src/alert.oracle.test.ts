/*
 * Alert.alert and useAlert().alert owe a root its own presentations and callbacks.
 * This checks the alert queue and root binding on return and after each host reply.
 *
 * a.alert('One'); a.alert('Two'); b.alert('Next') // → One and Next can show together
 * a.alert('Save?', '', choices) // → only the selected callback runs
 * a.alert('Save?'); root.dispose() // → no late callback or queued presentation
 * Alert.alert('Hello') // → the app queue before mount, E_ROOT_CONTEXT in an embedding
 * a.alert('Pick', '', fourButtons) // → synchronous E_UNSUPPORTED on Android
 *
 * Can a late press belong to a replacement document? Each document owns its
 * pending choices until disposal. Even a retained handle cannot present again.
 * The W5 Alert contract in reference/api-alert and guides/brownfield requires:
 * For every root, present requests to that root in order, independently of siblings.
 * For every answer, run only its button once or onDismiss on a cancelable dismissal.
 * For every disposed generation, drop pending and in-flight callbacks without
 * disturbing a sibling or a new generation.
 * For every global call, use the unique app queue or synchronously name both fixes.
 * For every malformed or unsupported request, throw before it can enter the queue.
 *
 * Enumerate reply orders, host results, root roles, malformed fields and counts
 * around each limit. Predict the visible sequence from the requested titles and
 * replies. Deferred host promises distinguish return from settlement. OS widgets
 * and renderer context lookup are exercised separately by integration tests.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { createAppStateBinding } from './app-state-binding.js';
import type { AlertStatic } from './platform.js';
import { Alert } from './platform.js';
import { mountRootLifetime } from './app-state.js';

const authority = 'W5 P1–P5, reference/api-alert and guides/brownfield';
const check = (law: string) => (_: unknown, trace: readonly Observation[], expected: unknown) =>
  differs('result', law, trace[0]?.value, expected) ?? pass;
function wrong(law: string, enumerated: number, name: string, value: unknown) {
  return {
    law,
    name,
    history: { enumerated },
    corrupt: (trace: readonly Observation[]) => trace.map((o) => ({ ...o, value })),
  };
}

function attempt(call: () => unknown) {
  try {
    return call() === undefined ? 'returned' : 'unexpected return';
  } catch (error) {
    if (error.code === 'E_ROOT_CONTEXT')
      return [
        error.code,
        error.message.includes('useAlert()'),
        error.message.includes('rootView.isAppRoot = true'),
        error.message.includes('before loading the bundle'),
      ];
    return error.code ?? error.name;
  }
}

const blocked = ['E_ROOT_CONTEXT', true, true, true];
oracleProperty<boolean, unknown>({
  id: 'P4',
  owns: ['packages/core/src/root-lifetime.js', 'packages/core/src/app-state-binding.js'],
  law: {
    statement:
      'For every ambiguous or embedded global call, throw E_ROOT_CONTEXT with both fixes synchronously. A unique app shares the hook queue before and after mount.',
    authority,
    limits: 'Two roots and both host roles.',
  },
  histories: [true, false],
  model: () => [blocked, []],
  driver(app, observe) {
    const g = globalThis as Record<string, unknown>;
    const seen: string[] = [];
    const previous = [g.__bakeHasAppRoot, g.__bnModules];
    g.__bakeHasAppRoot = app;
    g.__bnModules = { BakeDialogs: { showAlert: async (s: string) => seen.push(s) } };
    const a = mountRootLifetime(),
      b = mountRootLifetime();
    try {
      observe('result', [attempt(() => Alert.alert('ambiguous')), seen]);
    } finally {
      a.dispose();
      b.dispose();
      [g.__bakeHasAppRoot, g.__bnModules] = previous;
    }
  },
  check: check('P4'),
  calibrations: [wrong('P4', 0, 'omits the standalone fix', [['E_ROOT_CONTEXT', true, false, false], []])],
});

// The host records its receiver separately from the title the caller supplies.
// Each response is delivered twice to model duplicate native completion.
function host(os = 'android', app = false) {
  const trace: unknown[] = [];
  const pending = new Map<string, (index: number) => void>();
  const binding = createAppStateBinding(
    { __bakeHasAppRoot: app },
    (e: unknown) => trace.push(String(e)),
    (root: object) => ({
      os,
      showAlert(payload: string) {
        const { title } = JSON.parse(payload);
        trace.push((root === binding.documentRoot() ? 'A' : 'B') + ':' + title);
        return new Promise<number>((resolve) => pending.set(title, resolve));
      },
    }),
  );
  return {
    ...binding,
    trace,
    async reply(title: string, index = 0) {
      pending.get(title)?.(index);
      pending.get(title)?.(0);
      await Promise.resolve();
    },
  };
}

function ask(api: AlertStatic, trace: unknown[], title: string) {
  api.alert(title, '', [{ onPress: () => trace.push(title) }], {
    cancelable: true,
    onDismiss: () => trace.push('dismiss'),
  });
}

oracleProperty<string, unknown>({
  id: 'P1',
  owns: ['packages/core/src/alert.js', 'packages/core/src/root-lifetime.js'],
  law: {
    statement: 'For every root, present only its own FIFO head, independently of outstanding requests on another root.',
    authority,
    limits: 'Two requests per root, all six interleavings of their replies.',
  },
  histories: { enumerated: ['aabb', 'abab', 'abba', 'baab', 'baba', 'bbaa'], states: ['A first', 'B first'] },
  reached: (order) => [order[0].toUpperCase() + ' first'],
  model(order) {
    const expected = ['A:1', 'B:3', 'return'];
    for (const [i, key] of Array.from(order).entries()) {
      const offset = key === 'a' ? 1 : 3;
      if (order.indexOf(key) === i) expected.push(String(offset), key.toUpperCase() + ':' + (offset + 1));
      else expected.push(String(offset + 1));
      expected.push('reply');
    }
    return expected;
  },
  async driver(order, observe) {
    const h = host(),
      a = h.mountRootLifetime(),
      b = h.mountRootLifetime();
    try {
      ask(a.alert, h.trace, '1');
      ask(a.alert, h.trace, '2');
      ask(b.alert, h.trace, '3');
      ask(b.alert, h.trace, '4');
      h.trace.push('return');
      const replies = { a: ['1', '2'], b: ['3', '4'] };
      for (const key of order) {
        await h.reply(replies[key].shift());
        h.trace.push('reply');
      }
    } catch (e) {
      h.trace.push(String(e));
    } finally {
      a.dispose();
      b.dispose();
    }
    observe('result', h.trace);
  },
  check: check('P1'),
  calibrations: [wrong('P1', 0, 'one queue blocks B', ['A:1', 'return'])],
});

const results = [0, 1, 2, -1, -2, 3, 0.5, '1', 'reject', 'throw'];
oracleProperty<{ reply: number | string; cancelable: boolean }, unknown>({
  id: 'P2',
  owns: ['packages/core/src/alert.js'],
  law: {
    statement:
      'For every host reply invoke only the pressed callback once or onDismiss for a cancelable dismissal, then advance.',
    authority,
    limits: 'Three choices and invalid indices, a failed host and a throwing callback.',
  },
  histories: {
    enumerated: results.flatMap((reply) => [true, false].map((cancelable) => ({ reply, cancelable }))),
    states: ['press', 'dismiss', 'other'],
  },
  reached: ({ reply, cancelable }) => [
    [0, 1, 2].includes(Number(reply)) && typeof reply === 'number'
      ? 'press'
      : reply === -1 && cancelable
        ? 'dismiss'
        : 'other',
  ],
  model({ reply, cancelable }) {
    const events = new Map<unknown, unknown[]>([
      [0, [0]],
      [1, [1]],
      [2, [2]],
      [-1, cancelable ? ['dismiss'] : []],
      ['reject', ['failed']],
      ['throw', [0, 'failed']],
    ]);
    return [
      {
        title: 'Choose',
        message: 'Body',
        cancelable,
        buttons: [
          { text: 'OK', style: 'default' },
          { text: 'No', style: 'cancel' },
          { text: 'Yes', style: 'destructive' },
        ],
      },
      'return',
      ...(events.get(reply) ?? []),
      'next',
    ];
  },
  async driver({ reply, cancelable }, observe) {
    const trace: unknown[] = [];
    const binding = createAppStateBinding(
      {},
      (e: unknown) => trace.push(String(e)),
      () => ({
        os: 'ios',
        showAlert: async (payload: string) => {
          const spec = JSON.parse(payload);
          if (spec.title === 'next') {
            trace.push('next');
            return 0;
          }
          trace.push(spec);
          if (reply === 'reject') throw 'failed';
          return reply === 'throw' ? 0 : reply;
        },
      }),
    );
    const root = binding.mountRootLifetime();
    try {
      const buttons = [{ text: '' }, { text: 'No', style: 'cancel' }, { text: 'Yes', style: 'destructive' }].map(
        (button, index) => ({
          ...button,
          onPress: () => {
            trace.push(index);
            if (reply === 'throw') throw 'failed';
          },
        }),
      );
      const options = { cancelable, onDismiss: () => trace.push('dismiss') };
      root.alert.alert('Choose', 'Body', buttons, options);
      root.alert.alert('next');
      buttons.length = 0;
      options.onDismiss = () => trace.push('changed');
      trace.push('return');
      await Promise.resolve();
      await Promise.resolve();
    } catch (e) {
      trace.push(String(e));
    } finally {
      root.dispose();
    }
    observe('result', trace);
  },
  check: check('P2'),
  calibrations: [
    {
      law: 'P2',
      name: 'double press',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: [...(o.value as unknown[]), 0] })),
    },
  ],
});

oracleProperty<number, unknown>({
  id: 'P3',
  owns: ['packages/core/src/alert.js', 'packages/core/src/root-lifetime.js'],
  law: {
    statement:
      'For every disposed root, discard queued requests and late callbacks without affecting live or replacement generations.',
    authority,
    limits: 'Old press or dismissal, retained handle and a sibling with two requests.',
  },
  histories: { enumerated: [0, -1], states: ['late press', 'late dismiss'] },
  reached: (i) => [i === 0 ? 'late press' : 'late dismiss'],
  model: () => ['A:old', 'B:live', 'A:new', 'live', 'B:waiting', 'waiting', 'new'],
  async driver(index, observe) {
    const h = host(),
      a = h.mountRootLifetime(),
      b = h.mountRootLifetime();
    try {
      ask(a.alert, h.trace, 'old');
      ask(a.alert, h.trace, 'lost');
      ask(b.alert, h.trace, 'live');
      ask(b.alert, h.trace, 'waiting');
      a.dispose();
      ask(a.alert, h.trace, 'retained');
      a.alert.alert('stale', '', [
        {
          get text() {
            h.trace.push('read after disposal');
            return 'stale';
          },
        },
      ]);
      const next = h.documentRoot();
      ask(next.alert, h.trace, 'new');
      await h.reply('old', index);
      await h.reply('live');
      await h.reply('waiting');
      await h.reply('new');
      next.dispose();
    } catch (e) {
      h.trace.push(String(e));
    } finally {
      a.dispose();
      b.dispose();
    }
    observe('result', h.trace);
  },
  check: check('P3'),
  calibrations: [
    wrong('P3', 1, 'late dismissal', ['A:old', 'B:live', 'A:new', 'dismiss', 'live', 'B:waiting', 'waiting', 'new']),
  ],
});

// The script alternates both entry points across mount and while a second
// root comes and goes. A separate app-less host never has a global target.
oracleProperty<boolean, unknown>({
  id: 'P4-parity',
  owns: ['packages/core/src/root-lifetime.js', 'packages/core/src/app-state-binding.js', 'packages/core/src/alert.js'],
  law: {
    statement:
      'For every single app, pre-mount and mounted global alerts share the same presentations and callbacks as the hook. Without that app they fail synchronously.',
    authority,
    limits: 'App and embedded hosts before and after a sibling mount.',
  },
  histories: { enumerated: [true, false], states: ['app', 'embedded'] },
  reached: (app) => [app ? 'app' : 'embedded'],
  model: (app) =>
    app
      ? [
          'A:early',
          'returned',
          'returned',
          blocked,
          'returned',
          'early',
          'A:local',
          'local',
          'A:global',
          'global',
          'A:last',
          'last',
        ]
      : [blocked, 'A:local', blocked, blocked, blocked, 'local'],
  async driver(app, observe) {
    const h = host('ios', app);
    const call = (title: string) => h.trace.push(attempt(() => ask(h.Alert, h.trace, title)));
    call('early');
    const a = h.mountRootLifetime();
    try {
      ask(a.alert, h.trace, 'local');
      call('global');
      const b = h.mountRootLifetime();
      call('ambiguous');
      b.dispose();
      call('last');
      for (const title of ['early', 'local', 'global', 'last']) await h.reply(title);
    } catch (e) {
      h.trace.push(String(e));
    } finally {
      a.dispose();
    }
    observe('result', h.trace);
  },
  check: check('P4-parity'),
  calibrations: [
    wrong('P4-parity', 1, 'missing embedded fix', [
      ['E_ROOT_CONTEXT', false, true, true],
      'A:local',
      blocked,
      blocked,
      blocked,
      'local',
    ]),
  ],
});

const malformed: unknown[][] = [
  [],
  [null],
  [42],
  ['bad', null],
  ['bad', 1],
  ['bad', '', {}],
  ['bad', '', null],
  ...[
    null,
    [],
    1,
    undefined,
    { style: 'other' },
    { style: null },
    { text: 3 },
    { text: null },
    { onPress: false },
    { onPress: null },
  ].map((button) => ['bad', '', [button]]),
  ...[false, null, [], { cancelable: null }, { cancelable: 1 }, { onDismiss: 0 }, { onDismiss: null }].map(
    (options) => ['bad', '', [], options],
  ),
];
const limits = { android: 3, macos: 3, windows: 3, ios: Infinity, web: 2 };
const counts = Object.keys(limits).flatMap((os) => [4, 3, 2, 1, 0, 5].map((count) => ({ os, count })));
const inputs = [...counts, ...malformed.map((_, i) => ({ os: 'android', count: -1 - i }))];
const unsupported = ['E_UNSUPPORTED', [], 'E_UNSUPPORTED', ['first'], ['first', 'last']];
oracleProperty<{ os: string; count: number }, unknown>({
  id: 'P5',
  owns: ['packages/core/src/alert.js'],
  law: {
    statement:
      'For every invalid argument or excess button count, throw TypeError or E_UNSUPPORTED synchronously before enqueue without touching any presentation.',
    authority,
    limits: 'Zero to five buttons and invalid values in every typed field. Web uses the two-choice confirm fallback.',
  },
  histories: { enumerated: inputs, states: ['over', 'invalid', 'valid'] },
  reached: ({ os, count }) => [count < 0 ? 'invalid' : count > limits[os] ? 'over' : 'valid'],
  model({ os, count }) {
    if (count > limits[os]) return unsupported;
    if (count < 0) return ['TypeError', [], 'TypeError', ['first'], ['first', 'last']];
    const request = os === 'web' ? (count === 2 ? 'confirm' : 'pick') : count;
    return ['returned', [request], 'returned', [request, 'first'], [request, 'first', request, 'last']];
  },
  async driver({ os, count }, observe) {
    const seen: unknown[] = [];
    const show = (value: unknown) => {
      seen.push(value);
      return Promise.resolve(0);
    };
    const binding = createAppStateBinding(
      {},
      (e: unknown) => seen.push(String(e)),
      () =>
        os === 'web'
          ? { os, alert: show, confirm: () => show('confirm') }
          : {
              os,
              showAlert: (s: string) => {
                const { title, buttons, cancelable } = JSON.parse(s);
                if (cancelable !== false) seen.push(cancelable);
                return show(title === 'pick' ? buttons.length : title);
              },
            },
    );
    const root = binding.mountRootLifetime();
    try {
      const args = count < 0 ? malformed[-1 - count] : ['pick', '', Array.from({ length: count }, () => ({}))];
      const call = () => attempt(() => root.alert.alert(...args));
      const idle = call(),
        before = [...seen];
      await Promise.resolve();
      await Promise.resolve();
      root.alert.alert('first');
      const busy = call();
      root.alert.alert('last');
      const queued = [...seen];
      for (let i = 0; i < 6; i++) await Promise.resolve();
      observe('result', [idle, before, busy, queued, seen]);
    } catch (e) {
      observe('result', String(e));
    } finally {
      root.dispose();
    }
  },
  check: check('P5'),
  calibrations: [
    wrong('P5', 0, 'silently truncate four to three', [
      'returned',
      [3],
      'returned',
      [3, 'first'],
      [3, 'first', 3, 'last'],
    ]),
    wrong('P5', 0, 'reject asynchronously after returning', ['returned', [], 'returned', ['first'], ['first', 'last']]),
    wrong('P5', 0, 'throw after enqueue', [
      'E_UNSUPPORTED',
      [4],
      'E_UNSUPPORTED',
      [4, 'first'],
      [4, 'first', 4, 'last'],
    ]),
    wrong('P5', counts.length, 'coerce missing title', [
      'returned',
      [''],
      'returned',
      ['', 'first'],
      ['', 'first', '', 'last'],
    ]),
  ],
});

// Browser confirm has two answers. List the index each answer selects
// for each cancel placement, including no cancellation style and duplicates.
const fallback = (['none', 'first', 'second', 'both', 'single'] as const).flatMap((placement) =>
  [false, true].map((accept) => ({ placement, accept })),
);
oracleProperty<(typeof fallback)[number], unknown>({
  id: 'P2-browser',
  owns: ['packages/core/src/alert.js'],
  law: {
    statement:
      'For every browser answer run exactly the corresponding callback, with the first cancel choice (or first button) handling a negative reply.',
    authority,
    limits: 'One or two choices on alert and confirm hosts.',
  },
  histories: { enumerated: fallback, states: ['alert', 'confirm'] },
  reached: ({ placement }) => [placement === 'single' ? 'alert' : 'confirm'],
  model: ({ placement, accept }) => [
    placement === 'single' ? 'alert' : 'confirm',
    'Title\nBody',
    'return',
    { none: [0, 1], first: [0, 1], second: [1, 0], both: [0, 1], single: [0, 0] }[placement][Number(accept)],
  ],
  async driver({ placement, accept }, observe) {
    const trace: unknown[] = [];
    const binding = createAppStateBinding(
      {},
      (error: unknown) => trace.push(String(error)),
      () => ({
        os: 'web',
        alert: (text: string) => {
          trace.push('alert', text);
        },
        confirm: (text: string) => {
          trace.push('confirm', text);
          return accept;
        },
      }),
    );
    const root = binding.mountRootLifetime();
    try {
      const choices = ['first', 'second'].map((name, i) => ({
        style: placement === name || placement === 'both' ? 'cancel' : 'default',
        onPress: () => trace.push(i),
      }));
      root.alert.alert('Title', 'Body', placement === 'single' ? choices.slice(0, 1) : choices);
      trace.push('return');
      await Promise.resolve();
    } catch (e) {
      trace.push(String(e));
    } finally {
      root.dispose();
    }
    observe('result', trace);
  },
  check: check('P2-browser'),
  calibrations: [wrong('P2-browser', 4, 'ignores a second-position cancel', ['confirm', 'Title\nBody', 'return', 0])],
});
