/*
 * Alert must present on the requesting host and honor the root lifetime
 * even when reading a button calls back into the app. This exercises
 * app-state.js#alertHost and alert.js through the public API.
 *
 * Alert.alert('Save') // → show on this document's host
 * Alert.alert('Next') // → stay with that host while waiting
 * alerts.alert('Save', '', buttons) // → no presentation if a getter disposes the root
 * alerts.alert('Pick', '', choices) // → no fourth Android button added while reading a label
 *
 * Which root receives an alert if the bridge changes while the first answer
 * is pending? Under the W5 contract in reference/api-alert, for every live
 * document the queued choice belongs to the requesting host (P1). For every
 * disposed document even an unfinished request loses its callbacks (P3).
 * For every request, the number of choices accepted before enqueue must
 * respect the platform limit (P5).
 *
 * Enumerate structured and legacy bridges and the browser fallback. Replace
 * the presenter after requesting both dialogs and compare the recipients
 * and answers. Exercise disposal and growth during label lookup separately.
 * These are bridge traces. They do not predict OS widget styling.
 */
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { Alert, type AlertButton } from './platform.js';
import { mountRootLifetime } from './app-state.js';

const authority = 'W5 P1, P3 and P5, reference/api-alert';
const check = (law: string) => (_: unknown, trace: readonly Observation[], expected: unknown) =>
  differs('result', law, trace[0]?.value, expected) ?? pass;

async function withBridge(
  observe: (key: string, value: unknown) => void,
  run: (g: Record<string, unknown>, trace: unknown[]) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const keys = ['__bnModules', '__bnPlatform', 'alert', 'confirm', 'document'];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(g, key));
  const trace: unknown[] = [];
  try {
    await run(g, trace);
  } catch (error) {
    trace.push(String(error));
  } finally {
    keys.forEach((key, i) => {
      if (previous[i]) Object.defineProperty(g, key, previous[i]);
      else delete g[key];
    });
  }
  observe('result', trace);
}

const hosts = ['structured', 'legacy', 'browser', 'ios'];
oracleProperty<string, unknown>({
  id: 'P1-host',
  owns: ['packages/core/src/app-state.js#alertHost', 'packages/core/src/alert.js'],
  law: {
    statement: 'For every queued alert, use the presenter of the host that accepted it.',
    authority,
    limits: 'Two calls before and after mount, with a host switch before settlement.',
  },
  histories: { enumerated: hosts, states: hosts },
  reached: (host) => [host],
  model: (host) => [host + ':First', 'return', 'first', host + ':Second', 'second'],
  driver: (host, observe) =>
    withBridge(observe, async (g, trace) => {
      g.__bnPlatform = host === 'ios' ? 'ios' : host === 'browser' ? 'web' : 'android';
      const present = (title: string) => trace.push(host + ':' + title);
      const unexpected = () => trace.push('other host');
      const dialogs = {
        alert: (s: string) => present(s),
        confirm: (s: string) => {
          present(s);
          return true;
        },
      };
      g.alert = host === 'browser' ? dialogs.alert : unexpected;
      g.confirm = host === 'browser' ? dialogs.confirm : unexpected;
      g.__bnModules =
        host === 'browser'
          ? {}
          : {
              BakeDialogs:
                host === 'legacy'
                  ? dialogs
                  : {
                      showAlert: (raw: string, id?: string) => {
                        if (id !== undefined) trace.push(id);
                        const { title, buttons } = JSON.parse(raw);
                        present(title);
                        return buttons.length - 1;
                      },
                    },
            };
      Alert.alert('First', '', [{ onPress: () => trace.push('first') }]);
      const root = mountRootLifetime();
      try {
        root.alert.alert('Second', '', [
          { style: 'cancel' },
          ...(host === 'ios' ? [{}, {}] : []),
          { onPress: () => trace.push('second') },
        ]);
        g.alert = g.confirm = unexpected;
        g.__bnModules = { BakeDialogs: { showAlert: unexpected, confirm: unexpected } };
        trace.push('return');
        await Promise.resolve();
        await Promise.resolve();
      } finally {
        root.dispose();
      }
    }),
  check: check('P1-host'),
  calibrations: [
    {
      law: 'P1-host',
      name: 'lookup after host switch',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: ['structured:First', 'return', 'first', 'other host'] })),
    },
  ],
});

const changes = ['dispose', 'append'];
oracleProperty<string, unknown>({
  id: 'P3-P5-snapshot',
  owns: ['packages/core/src/alert.js', 'packages/core/src/root-lifetime.js'],
  law: {
    statement: 'For every alert read the initial choice count and honor disposal until enqueue.',
    authority,
    limits: 'Android at capacity, a button getter reenters during validation.',
  },
  histories: { enumerated: changes, states: changes },
  reached: (change) => [change],
  model: (change) => (change === 'dispose' ? [] : [3, 'press']),
  driver: (change, observe) =>
    withBridge(observe, async (g, trace) => {
      g.__bnPlatform = 'android';
      g.__bnModules = {
        BakeDialogs: {
          showAlert: (raw: string) => {
            trace.push(JSON.parse(raw).buttons.length);
            return 0;
          },
        },
      };
      const root = mountRootLifetime();
      try {
        const buttons: AlertButton[] = [
          {
            get text() {
              if (change === 'dispose') root.dispose();
              else buttons.push({});
              return 'Go';
            },
            onPress: () => trace.push('press'),
          },
          {},
          {},
        ];
        root.alert.alert('Question', '', buttons);
        await Promise.resolve();
      } finally {
        root.dispose();
      }
    }),
  check: check('P3-P5-snapshot'),
  calibrations: [
    {
      law: 'P3-P5-snapshot',
      name: 'revive a disposed request',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: [3, 'press'] })),
    },
  ],
});

// P5 accepts null at every positional boundary, including the title.
// Enumerate all combinations so an omitted middle argument cannot shift the rest.
const nulls = Array.from({ length: 16 }, (_, mask) => mask);
oracleProperty<number, unknown>({
  id: 'P5-null',
  owns: ['packages/core/src/alert.js'],
  law: {
    statement: 'For every positional argument null and undefined produce the same empty defaults.',
    authority,
    limits: 'All sixteen combinations, plus each position amid non-empty fields.',
  },
  histories: { enumerated: nulls, states: ['all omitted', 'all null'] },
  reached: (m) => (m === 0 ? ['all omitted'] : m === 15 ? ['all null'] : []),
  model: (m) => [
    { title: '', message: '', buttons: [], cancelable: false },
    {
      title: m & 1 ? '' : 'T',
      message: m & 2 ? '' : 'M',
      buttons: m & 4 ? [] : [{ text: 'Go', style: 'default' }],
      cancelable: !(m & 8),
    },
  ],
  driver: (mask, observe) =>
    withBridge(observe, async (g, trace) => {
      g.__bnModules = {
        BakeDialogs: {
          showAlert: (raw: string) => {
            trace.push(JSON.parse(raw));
            return 0;
          },
        },
      };
      const root = mountRootLifetime();
      try {
        for (const defaults of [
          [undefined, undefined, undefined, undefined],
          ['T', 'M', [{ text: 'Go' }], { cancelable: true }],
        ]) {
          root.alert.alert(...defaults.map((v, i) => (mask & (1 << i) ? null : v)));
          await Promise.resolve();
        }
      } finally {
        root.dispose();
      }
    }),
  check: check('P5-null'),
  calibrations: [
    {
      law: 'P5-null',
      name: 'rejects null message',
      history: { enumerated: 2 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: ['TypeError'] })),
    },
  ],
});

const missing = [
  'empty',
  'alert missing',
  'confirm missing',
  'detached',
  'malformed',
  'cancel only',
  'global fallback',
  'partial',
];
oracleProperty<string, unknown>({
  id: 'P5-availability',
  owns: ['packages/core/src/app-state.js#alertHost', 'packages/core/src/alert.js'],
  law: {
    statement:
      'For every request with no usable presenter, synchronously throw E_UNAVAILABLE without presenting or joining the queue.',
    authority,
    limits: 'Missing or detached bridge, idle or busy, both browser actions.',
  },
  histories: { enumerated: missing, states: missing },
  reached: (mode) => [mode],
  model: () => ['E_UNAVAILABLE', 'first', 'E_UNAVAILABLE', 'last'],
  driver: (mode, observe) =>
    withBridge(observe, async (g, trace) => {
      g.__bnPlatform = 'android';
      g.alert = g.confirm = mode === 'global fallback' ? () => trace.push('wrong window') : undefined;
      const showAlert = (raw: string) => {
        trace.push(JSON.parse(raw).title);
        return 0;
      };
      const bad = {
        empty: undefined,
        'alert missing': { confirm: () => true },
        'confirm missing': { alert: () => {} },
        detached: { showAlert, canPresentAlert: () => false },
        malformed: { showAlert: true },
        'cancel only': { dismissAlert() {} },
        'global fallback': {},
        partial: { showAlert: true, dismissAlert() {} },
      }[mode];
      const root = mountRootLifetime();
      function tryRequest() {
        g.__bnModules = { BakeDialogs: bad };
        try {
          root.alert.alert('bad', '', mode === 'confirm missing' ? [{}, {}] : []);
          trace.push('returned');
        } catch (error) {
          trace.push(error.code);
        }
      }
      try {
        tryRequest();
        g.__bnModules = { BakeDialogs: { showAlert, canPresentAlert: () => true } };
        root.alert.alert('first');
        tryRequest();
        g.__bnModules = { BakeDialogs: { showAlert } };
        root.alert.alert('last');
        for (let i = 0; i < 6; i++) await Promise.resolve();
      } finally {
        root.dispose();
      }
    }),
  check: check('P5-availability'),
  calibrations: [
    {
      law: 'P5-availability',
      name: 'fails after enqueue',
      history: { enumerated: 3 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: ['returned', 'bad', 'first', 'returned', 'bad', 'last'] })),
    },
  ],
});

oracleProperty<boolean, unknown>({
  id: 'P3-close',
  owns: ['packages/core/src/app-state.js#alertHost', 'packages/core/src/alert.js'],
  law: {
    statement:
      'For every teardown dismiss only the open presentation of the disposed root, never its sibling or a queued request.',
    authority,
    limits: 'Two active roots sharing a module, either disposal order.',
  },
  histories: [false, true],
  model: (first) => (first ? ['A', 'B', 'close A', 'B pressed'] : ['A', 'B', 'close B', 'A pressed']),
  driver: (first, observe) =>
    withBridge(observe, async (g, trace) => {
      const active = new Map<string, string>();
      const replies: Array<(n: number) => void> = [];
      g.__bnModules = {
        BakeDialogs: {
          canPresentAlert: () => true,
          showAlert: (raw: string, id: string) => {
            const title = JSON.parse(raw).title;
            trace.push(title);
            active.set(id, title);
            return new Promise<number>((resolve) => replies.push(resolve));
          },
          dismissAlert: (id: string) => trace.push('close ' + active.get(id)),
        },
      };
      const a = mountRootLifetime(),
        b = mountRootLifetime();
      try {
        for (const [root, title] of [
          [a, 'A'],
          [b, 'B'],
        ] as const) {
          root.alert.alert(title, '', [{ onPress: () => trace.push(title + ' pressed') }]);
        }
        const old = first ? a : b;
        old.alert.alert('lost');
        old.dispose();
        old.dispose();
        for (const resolve of replies) resolve(0);
        await Promise.resolve();
      } finally {
        a.dispose();
        b.dispose();
      }
    }),
  check: check('P3-close'),
  calibrations: [
    {
      law: 'P3-close',
      name: 'dismiss the front window',
      history: { enumerated: 1 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: ['A', 'B', 'close B', 'B pressed'] })),
    },
  ],
});

// The browser can keep running JS while an HTML dialog is open. A document
// can be detached or overridden by an embedding's structured presenter.
const pages = [
  'over limit',
  'ok',
  'confirm',
  'cancel',
  'escape',
  'dispose',
  'no body',
  'no view',
  'no dialog',
  'override',
  'native document',
];
oracleProperty<string, unknown>({
  id: 'P1-web',
  owns: [
    'packages/core/src/app-state.js#alertHost',
    'packages/core/src/browser-alert.js',
    'packages/core/src/alert.js',
  ],
  law: {
    statement:
      'For every browser alert, open on the owning page and close on the selected answer or disposal. Reject a page without modal support before enqueue.',
    authority,
    limits: 'Dialog commands, visible title, labels, focus, close and remove. Browser painting is exercised in E2E.',
  },
  histories: { enumerated: pages, states: pages },
  reached: (page) => [page],
  model: (mode) => {
    if (mode === 'over limit') return ['E_UNSUPPORTED', true];
    if (mode.startsWith('no ') || mode === 'native document') return ['E_UNAVAILABLE'];
    if (mode === 'override') return ['native', 'returned', 'yes'];
    const buttons = mode === 'ok' ? ['OK'] : ['Cancel', 'OK'];
    return [
      ['dialog', 'aria-label', 'Question'],
      ['visible', 'Question', buttons, buttons.map((b) => b === 'OK'), true],
      'returned',
      ...(mode === 'escape' ? ['prevent'] : []),
      'closed',
      'removed',
      ...(mode === 'dispose' ? [] : [['cancel', 'escape'].includes(mode) ? 'no' : 'yes']),
    ];
  },
  driver: (mode, observe) =>
    withBridge(observe, async (g, trace) => {
      let dialog: ElementStub;
      class ElementStub {
        style = { cssText: '' };
        children: ElementStub[] = [];
        textContent = '';
        type = '';
        autofocus = false;
        onclick: () => void;
        oncancel: (e: unknown) => void;
        constructor(readonly tag: string) {}
        setAttribute(name: string, value: string) {
          trace.push([this.tag, name, value]);
        }
        append(el: ElementStub) {
          this.children.push(el);
        }
        showModal() {
          const [p, actions] = this.children;
          const buttons = actions.children;
          trace.push([
            'visible',
            p.textContent,
            buttons.map((b) => b.textContent),
            buttons.map((b) => b.autofocus),
            dialog === this &&
              [p, actions, this, ...buttons].every((el) => Boolean(el.style.cssText)) &&
              buttons.every((b) => b.type === 'button'),
          ]);
        }
        close() {
          trace.push('closed');
        }
        remove() {
          trace.push('removed');
        }
      }
      g.__bnPlatform = mode === 'native document' ? 'android' : 'web';
      g.__bnModules =
        mode === 'override'
          ? {
              BakeDialogs: {
                showAlert: () => {
                  trace.push('native');
                  return 1;
                },
              },
            }
          : {};
      g.document = {
        defaultView: mode === 'no view' ? null : { HTMLDialogElement: mode === 'no dialog' ? undefined : ElementStub },
        body:
          mode === 'no body'
            ? null
            : {
                append: (el: ElementStub) => {
                  dialog = el;
                },
              },
        createElement: (tag: string) => new ElementStub(tag),
      };
      const root = mountRootLifetime();
      try {
        const yes = { onPress: () => trace.push('yes') },
          no = { style: 'cancel', onPress: () => trace.push('no') };
        try {
          root.alert.alert('Question', '', mode === 'over limit' ? [no, yes, yes] : mode === 'ok' ? [yes] : [no, yes]);
          trace.push('returned');
        } catch (e) {
          trace.push(e.code);
          if (mode === 'over limit') trace.push(e.message.includes('2 buttons on web'));
          return;
        }
        if (mode === 'dispose') root.dispose();
        else if (mode === 'escape') dialog!.oncancel({ preventDefault: () => trace.push('prevent') });
        else if (mode !== 'override') dialog!.children[1].children.at(mode === 'cancel' ? 0 : -1)!.onclick();
        await Promise.resolve();
      } finally {
        root.dispose();
      }
    }),
  check: check('P1-web'),
  calibrations: [
    {
      law: 'P1-web',
      name: 'leaves the modal open',
      history: { enumerated: 5 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: (o.value as unknown[]).slice(0, 3) })),
    },
  ],
});
