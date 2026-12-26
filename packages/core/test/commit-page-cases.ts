import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// What an app sees when the host sends events inside a commit (#638). Each renderer runs these cases with
// the same page of its own. The page has the buttons 'once', 'twice', 'hide' and 'remove', which set `mode`.
// 'twice' also sets a state in a layout effect: a second commit. Each handler calls `report(name, mode)` and
// adds its name to the text "Seen". The field is controlled, 'submit' reports its value. The lists
// 'list' and 'recycled' (`recycleItems`) show `counts[0]` rows, and `counts[1]` after the second commit of
// 'twice'. A row shows the key of its item and `mode`.

export interface PageProps {
  report(name: string, mode: string): void;
  counts: number[];
}
interface Sent {
  /** The number of the commit after the press that the events arrive in. Without it they arrive after the press. */
  inCommit?: number;
  /** Types of `AT`. 'bind 7' gives the first slot of 'list' row 7, 'recycle 7' that of 'recycled'. */
  events: string[];
  /** What the host sends in the commit after that one. */
  next?: string[];
  counts?: number[];
  throws?: string;
  /** A job of someone else throws before the waiting events run. The press on 'submit' comes then. */
  foreign?: boolean;
  /** Buttons that are pressed at the end, one after the other. */
  afterwards?: string[];
}

const AT: Record<string, string> = {
  bind: 'list',
  recycle: 'recycled',
  blur: 'field',
  input: 'field',
  scroll: 'scroll',
  load: 'image',
  transitionend: 'moving',
  animationend: 'moving',
};

async function press(
  renderer: any,
  App: unknown,
  button: string,
  { inCommit, events, next = [], counts = [20, 20], throws, foreign, afterwards = [] }: Sent,
) {
  const bn: any = createMockHost();
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('__bn', bn);
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  let size = 10;
  bn.rect = () => ({ x: 0, y: 0, width: size, height: size });
  const signal = createSignalSession(bn);
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child: any) => nodes(child))];
  const label = (name: string) => nodes().find((node) => (node.attrs.get('aria-label') ?? node.className) === name);
  const text = (start: string) =>
    nodes()
      .map((node) => node.text)
      .find((value) => value?.startsWith(start))
      ?.slice(start.length)
      .trim();
  /** What the slots of a list show. */
  const shown = (list: string): string[] =>
    label(list).children.map((slot: any) => nodes(slot).find((node) => node.text)?.text ?? '');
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
  const dispatch = (key: number, type: string, extra = '', payload = 0) =>
    bridge(() => {
      signal.dispatchFromNative(root, element, null, key, type, payload, extra);
      if (type === 'bind') atReturn = shown('list');
    });
  bridge(() =>
    root.render(App, {
      report(name: string, mode: string) {
        log.push(name + ' ' + mode);
        if (name === throws) throw new Error('app');
      },
      counts,
    }),
  );
  expect(errors).toEqual([]);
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
  let atReturn: string[] = [];
  const send = (entries = events) => {
    for (const entry of entries) {
      const [type, row = '0'] = entry.split(' ');
      if (type === 'resize') size = 20;
      const key = type === 'resize' ? 0 : keys[type];
      dispatch(key, type === 'recycle' ? 'bind' : type, type === 'input' ? 'typed' : '', Number(row));
    }
  };
  const commit = bn.commit;
  let commits = 0;
  bn.commit = () => {
    const result = commit();
    if (++commits === inCommit) {
      send();
      if (foreign)
        microtasks.push(() => {
          throw new Error('foreign');
        });
    }
    if (commits === inCommit! + 1) send(next);
    return result;
  };
  dispatch(bn.key(label(button)), 'press');
  if (foreign) dispatch(bn.key(label('submit')), 'press');
  if (!inCommit) send();
  else expect(commits, 'the page made too few commits').toBeGreaterThanOrEqual(inCommit);
  for (const name of afterwards) dispatch(bn.key(label(name)), 'press');
  const seen = text('Seen')!.slice(seenBefore).trim();
  const rows = { list: shown('list'), recycled: shown('recycled') };
  const mode = text('Mode');
  root.dispose?.();
  root.unmount?.();
  signal.dispose();
  return { log, errors, seen, writes, rows, atReturn, mode };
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
    test('typed text, then the blur, of a field that a press hides: ' + when, async () => {
      const events = ['input', 'blur'];
      expect(await press(renderer, App, 'hide', { inCommit, events })).toMatchObject(heard('hide', ...events));
    });
    test('no onBlur for a field that a press removes, as in Chromium: ' + when, async () => {
      expect(await press(renderer, App, 'remove', { inCommit, events: ['blur'] })).toMatchObject(heard('remove'));
    });
    test(
      'typed text, then the blur, of a field that a press removes: nobody hears it, the page works on: ' + when,
      async () => {
        const got = await press(renderer, App, 'remove', {
          inCommit,
          events: ['input', 'blur'],
          afterwards: ['submit', 'once'],
        });
        expect(got).toMatchObject({ log: ['submit old'], errors: [], seen: '', mode: 'once 0' });
      },
    );
    test('what the handlers of a field set, that a press hides, is there for the next press: ' + when, async () => {
      const got = await press(renderer, App, 'hide', {
        inCommit,
        events: ['input', 'blur'],
        afterwards: ['submit', 'once'],
      });
      expect(got).toMatchObject({ log: ['input hide', 'blur hide', 'submit typed'], errors: [], mode: 'once 0' });
    });
    test('typed text stays in a controlled field: ' + when, async () => {
      const { log, writes, errors } = await press(renderer, App, 'twice', { inCommit, events: ['input'] });
      expect({ log, errors }).toEqual({ log: ['input twice'], errors: [] });
      expect(writes.filter((value) => value !== 'typed')).toEqual([]);
    });
    test('a row that the list binds shows its item and the new state: ' + when, async () => {
      const { rows, errors } = await press(renderer, App, 'once', { inCommit, events: ['bind 7', 'recycle 7'] });
      expect([rows.list[0], rows.recycled[0], ...errors]).toEqual(['Row 7 once', 'Row 7 once']);
    });
    test('a handler that throws stops no other one: ' + when, async () => {
      const got = await press(renderer, App, 'once', { inCommit, events: ['input', 'scroll'], throws: 'input' });
      expect(got).toMatchObject({ log: ['input once', 'scroll once'], errors: ['app'], seen: 'scroll' });
    });
  }
  for (const recycle of [false, true]) {
    const [event, list] = recycle ? (['recycle', 'recycled'] as const) : (['bind', 'list'] as const);
    const name = recycle ? ' with recycleItems' : '';
    test('a list' + name + ' gets shorter while a row waits: each slot shows a row that exists', async () => {
      const { rows, errors } = await press(renderer, App, 'twice', {
        inCommit: 1,
        events: [event + ' 7'],
        counts: [20, 3],
      });
      expect(errors).toEqual([]);
      expect(rows[list]).toEqual(['Row 0 twice', 'Row 1 twice', 'Row 2 twice']);
    });
    test('a list' + name + ' gets longer while a row waits: the slot shows that row', async () => {
      const { rows, errors } = await press(renderer, App, 'twice', {
        inCommit: 1,
        events: [event + ' 2'],
        counts: [3, 20],
      });
      expect(errors).toEqual([]);
      expect(rows[list].slice(0, 4)).toEqual(['Row 2 twice', 'Row 1 twice', 'Row 2 twice', 'Row 3 twice']);
      expect(rows[list]).toHaveLength(20);
    });
    test('rows for one slot' + name + ' keep the order of the host while the waiting work runs', async () => {
      const { rows, errors } = await press(renderer, App, 'once', {
        inCommit: 1,
        events: ['scroll', event + ' 7'],
        next: [event + ' 8'],
      });
      expect([rows[list][0], ...errors]).toEqual(['Row 8 once']);
    });
  }
  test('a fling gets the content of its row before the call returns', async () => {
    expect((await press(renderer, App, 'once', { events: ['bind 7'] })).atReturn[0]).toBe('Row 7 once');
  });
  test('a press after a failed job sees the text that was typed before it', async () => {
    const got = await press(renderer, App, 'once', { inCommit: 1, events: ['input'], foreign: true });
    expect(got).toMatchObject({ log: ['input once', 'submit typed'], errors: ['foreign'] });
  });
  test('the second commit really comes: its events wait for its end too', async () => {
    expect(await press(renderer, App, 'twice', { inCommit: 2, events: ['scroll'] })).toMatchObject(
      heard('twice', 'scroll'),
    );
  });
}
