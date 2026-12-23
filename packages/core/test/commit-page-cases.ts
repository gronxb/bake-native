import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// What an app sees when the host sends events inside a commit (#638). Each renderer runs these cases with
// the same page of its own. The page has the buttons 'once', 'twice', 'hide' and 'remove', which set `mode`.
// 'twice' also sets a state in a layout effect: a second commit. Each handler calls `report(name, mode)`
// and adds its name to the text "Seen". The field is controlled.

export interface PageProps {
  report(name: string, mode: string): void;
}
interface Sent {
  /** The number of the commit after the press that the events arrive in. Without it they arrive after the press. */
  inCommit?: number;
  events: string[];
  throws?: string;
}

const AT: Record<string, string> = {
  blur: 'field',
  input: 'field',
  scroll: 'scroll',
  load: 'image',
  transitionend: 'moving',
  animationend: 'moving',
};

async function press(renderer: any, App: unknown, button: string, { inCommit, events, throws }: Sent) {
  const bn: any = createMockHost();
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('__bn', bn);
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  let size = 10;
  bn.rect = () => ({ x: 0, y: 0, width: size, height: size });
  const signal = createSignalSession(bn);
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child: any) => nodes(child))];
  const label = (name: string) => nodes().find((node) => node.attrs.get('aria-label') === name);
  const text = (start: string) =>
    nodes()
      .map((node) => node.text)
      .find((value) => value?.startsWith(start))
      ?.slice(start.length)
      .trim();
  const element = (id: number) => ({ id });
  const log: string[] = [];
  const errors: string[] = [];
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
  // As `bake_jsi_dispatch_event`: each event empties the microtask queue, also one inside a commit. Hermes
  // stops at the first job that throws (`Runtime::drainJobs`), and the bridge reports the error.
  const bridge = (work: () => void) => {
    try {
      work();
      while (microtasks.length) microtasks.shift()!();
    } catch (error) {
      errors.push((error as Error).message);
    }
  };
  const dispatch = (key: number, type: string, extra = '') =>
    bridge(() => signal.dispatchFromNative(root, element, null, key, type, 0, extra));
  bridge(() =>
    root.render(App, {
      report(name: string, mode: string) {
        log.push(name + ' ' + mode);
        if (name === throws) throw new Error('app');
      },
    }),
  );
  await new Promise((done) => setTimeout(done));
  bridge(() => {});
  const keys = Object.fromEntries(Object.entries(AT).map(([type, name]) => [type, bn.key(label(name))]));
  dispatch(keys.blur, 'focus');
  log.length = 0;
  errors.length = 0;
  const seenBefore = text('Seen')!.length;
  const writes: string[] = [];
  const attr = bn.attr;
  bn.attr = (node: any, name: string, value: unknown) => {
    if (name === 'value') writes.push(String(value));
    return attr(node, name, value);
  };
  const send = () => {
    for (const type of events) {
      if (type === 'resize') size = 20;
      dispatch(type === 'resize' ? 0 : keys[type], type, type === 'input' ? 'typed' : '');
    }
  };
  const commit = bn.commit;
  let commits = 0;
  bn.commit = () => {
    const result = commit();
    if (++commits === inCommit) send();
    return result;
  };
  dispatch(bn.key(label(button)), 'press');
  if (!inCommit) send();
  else expect(commits, 'the page made too few commits').toBeGreaterThanOrEqual(inCommit);
  const seen = text('Seen')!.slice(seenBefore).trim();
  root.dispose?.();
  root.unmount?.();
  signal.dispose();
  return { log, errors, seen, writes };
}

/** Which handlers ran, the mode they saw, and what they set: it must be on the screen before the turn ends. */
const heard = (mode: string, ...names: string[]) => ({
  log: names.map((name) => name + ' ' + mode),
  errors: [] as string[],
  seen: names.join(' '),
});

export function commitPageCases(renderer: unknown, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());
  for (const inCommit of [undefined, 1]) {
    const when = inCommit ? 'inside the commit' : 'after the commit';
    for (const events of [['input', 'blur'], ['scroll'], ['load'], ['transitionend'], ['animationend']])
      test(events.join(' and ') + ' ' + when, async () => {
        expect(await press(renderer, App, 'once', { inCommit, events })).toMatchObject(heard('once', ...events));
      });
    test('a new window size ' + when + ' runs onLayout once', async () => {
      const got = await press(renderer, App, 'once', { inCommit, events: ['resize'] });
      expect(got).toMatchObject(heard('once', 'layout'));
    });
    test('the blur of a field that a press hides with its parent, ' + when, async () => {
      expect(await press(renderer, App, 'hide', { inCommit, events: ['blur'] })).toMatchObject(heard('hide', 'blur'));
    });
    test('no onBlur for a field that a press removes, as in Chromium: ' + when, async () => {
      expect(await press(renderer, App, 'remove', { inCommit, events: ['blur'] })).toMatchObject(heard('remove'));
    });
    test('typed text stays in a controlled field: ' + when, async () => {
      const { log, writes, errors } = await press(renderer, App, 'twice', { inCommit, events: ['input'] });
      expect({ log, errors }).toEqual({ log: ['input twice'], errors: [] });
      expect(writes.filter((value) => value !== 'typed')).toEqual([]);
    });
    test('a handler that throws stops no other one: ' + when, async () => {
      const got = await press(renderer, App, 'once', { inCommit, events: ['input', 'scroll'], throws: 'input' });
      expect(got).toMatchObject({ log: ['input once', 'scroll once'], errors: ['app'], seen: 'scroll' });
    });
  }
  test('the second commit really comes: its events wait for its end too', async () => {
    expect(await press(renderer, App, 'twice', { inCommit: 2, events: ['scroll'] })).toMatchObject(
      heard('twice', 'scroll'),
    );
  });
}
