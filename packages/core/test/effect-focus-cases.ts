import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// `focus()` and `blur()` in an effect, on an element that is not a text field (#801). iOS and Android do not
// report its focus, so core sends the events during the call. Each renderer runs these cases with the same page
// of its own. The expected text was measured in Chromium 159 with the web build of each renderer.
//
// The page writes `render` for each render, `{` and `}` around the calls, and each event with the state that its
// handler sees: `n` counts the updates, `f` the events. Each handler sets state.

export interface PageProps {
  kind: 'view' | 'button';
  hook: 'layout' | 'effect';
  /** Whether the element has no `onBlur`. */
  quiet: boolean;
  call(): void;
  log(entry: string): void;
  /** Whether the effect makes the call. */
  live(): boolean;
  api: { bump?: () => void };
}

const CALLS = {
  'focus()': (events: string) => events.replace(' blur', ''),
  'blur()': (events: string) => events.replace('focus ', ''),
  'focus() then blur()': (events: string) => events,
  // The same calls, but nobody hears the blur. Octane ran the effect without end here.
  'focus() then blur() without onBlur': (events: string) => events.replace(' blur', ''),
};
type Calls = keyof typeof CALLS;

/** An effect that never stops must fail, not block the run. */
const LIMIT = 20;

async function run(
  renderer: any,
  App: unknown,
  kind: PageProps['kind'],
  hook: PageProps['hook'],
  calls: Calls,
  at: string,
) {
  const bn: any = createMockHost();
  bn.platform = 'ios';
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('__bn', bn);
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  const signal: any = createSignalSession(bn);
  const element = (id: number) => ({ id });
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child: any) => nodes(child))];
  const label = (name: string) => nodes().find((node) => node.attrs.get('aria-label') === name);
  const errors: string[] = [];
  const log: string[] = [];
  const attempt = (work: () => void) => {
    try {
      work();
    } catch (error) {
      errors.push((error as Error).message);
    }
  };
  const drain = () => {
    for (let left = 200; microtasks.length && left > 0; left--) attempt(microtasks.shift()!);
    microtasks.length = 0;
  };
  const turn = (work: () => void) => {
    attempt(work);
    drain();
  };
  // React runs a `useEffect` in a task of its own.
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((done) => setTimeout(done, 5));
      drain();
    }
  };
  const root = renderer.createRoot(
    {
      id: 'native',
      signal,
      updates: { classify: () => 'update' },
      hasPublicInstance: () => true,
      events: {
        classify: (name: string) =>
          /^on[A-Z]/.test(name)
            ? { type: name === 'onPress' ? 'click' : name.slice(2).toLowerCase(), priority: 'discrete' }
            : null,
      },
      getPublicInstance: (_: unknown, id: number) => element(id),
      prepareBatch: (_: unknown, batch: object) => ({
        apply: () => signal.applyBatch(batch, root, element),
        abort() {},
      }),
    },
    { scheduleMicrotask: signal.scheduleAfterCommit },
  );
  signal.setHostContext(root, element);
  const text = () => nodes().find((node) => node.text?.startsWith('N '))?.text;
  // What the screen shows when the turn of the update or the press ends, before any later task.
  let atTurnEnd: string | undefined;
  const box = () => signal.byKey.get(bn.key(label('box'))).id;
  let live = at === 'the first render';
  let count = 0;
  const api: PageProps['api'] = {};
  const props: PageProps = {
    kind,
    hook,
    quiet: calls.endsWith('without onBlur'),
    log: (entry) => log.push(entry),
    live: () => live,
    api,
    call() {
      if (++count > LIMIT) return;
      log.push('{');
      attempt(() => {
        if (calls !== 'blur()') signal.focus(box());
        if (calls !== 'focus()') signal.blur(box());
      });
      log.push('}');
    },
  };
  turn(() => root.render(App, props));
  await settle();
  if (!live) {
    if (calls === 'blur()') turn(() => signal.focus(box()));
    await settle();
    log.length = 0;
    live = true;
    if (at === 'a press')
      turn(() => signal.dispatchFromNative(root, element, null, bn.key(label('go')), 'press', 0, ''));
    else turn(() => api.bump!());
    atTurnEnd = text();
    await settle();
  }
  const shown = text();
  root.dispose?.();
  signal.dispose();
  return { log: count > LIMIT ? 'the effect never stops' : log.join(' '), shown, atTurnEnd, errors };
}

export function effectFocusCases(renderer: unknown, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());
  for (const hook of ['layout', 'effect'] as const)
    for (const at of ['the first render', 'an update', 'a press'])
      for (const calls of Object.keys(CALLS) as Calls[])
        for (const kind of ['view', 'button'] as const) {
          // Nothing has the focus at the first render.
          if (calls === 'blur()' && at === 'the first render') continue;
          test(`${calls} on a ${kind} in a ${hook === 'layout' ? 'layout effect' : 'useEffect'} after ${at}`, async () => {
            const { log, shown, atTurnEnd, errors } = await run(renderer, App, kind, hook, calls, at);
            const n = at === 'the first render' ? 0 : 1;
            const before = calls === 'blur()' ? 1 : 0;
            const heard = CALLS[calls]('focus blur').split(' ');
            expect(errors).toEqual([]);
            // After a press core sends the events after the commit, so a focus that has moved on is not heard (#800).
            if (at === 'a press') expect(log.match(/\{/g)).toEqual(['{']);
            else {
              const events = heard.map((type) => `${type}(n${n} f${before})`).join(' ');
              expect(log).toBe(`render { ${events} } render`);
              expect(shown).toBe(`N ${n} F ${before + heard.length}`);
            }
            if (at === 'a press' && !calls.includes('then')) {
              expect(shown).toBe(`N 1 F ${before + 1}`);
              expect(atTurnEnd).toBe(shown);
            }
          });
        }
}
