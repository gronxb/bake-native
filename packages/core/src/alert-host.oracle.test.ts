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
  const keys = ['__bnModules', '__bnPlatform', 'alert', 'confirm'];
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
      g.__bnPlatform = host === 'ios' ? 'ios' : 'android';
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
                      showAlert: (raw: string) => {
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
