// What core tells a host for `refreshing` and `onRefresh`, and how it answers a pull
// (docs/design/pull-to-refresh/cases.json).
import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

const [list, other, card] = [1, 2, 3];

function page(type = 'ScrollView', props: Record<string, unknown> = {}) {
  const host: any = createMockHost();
  const writes: string[] = [];
  let onRefresh: (event: any) => void = () => {};
  const session: any = createSignalSession({
    ...host,
    attr(h: any, name: string, value: string | null) {
      if (name.includes('refresh')) writes.push(`${name.slice('data-bake-'.length)}=${value}`);
      host.attr(h, name, value);
    },
    commit() {
      writes.push('commit');
      return host.commit();
    },
  });
  const root = {
    dispatchEvent: (_: number, event: any) => onRefresh(event),
    eventScope: (_: unknown, run: () => void) => run(),
  };
  const element = (id: number) => ({ id });
  const batch = (...commands: any[]) => session.applyBatch({ commands }, root, element);
  const listen = (id: number, listener: any) => ({ op: 'event', id, type: 'refresh', listener });
  batch(
    { op: 'create', id: list, type, props: { 'data-bake-refreshing': false, ...props } },
    { op: 'create', id: other, type: 'View', props: {} },
    listen(list, { id: 10 }),
    { op: 'insert', id: list },
    { op: 'insert', id: other },
  );
  return {
    session,
    writes,
    batch,
    listen,
    drain: () => writes.splice(0),
    refreshing: (value: boolean) => ({ op: 'update', id: list, props: { 'data-bake-refreshing': value } }),
    pull(handler: (event: any) => void, id = list) {
      onRefresh = handler;
      return session.dispatchFromNative(root, element, null, session.keyForId(id), 'refresh', 0, '');
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test.each(['ScrollView', 'List'])('%s: a new scroller says what it has', (type) => {
  expect(
    page(type)
      .drain()
      .filter((write) => write !== 'commit'),
  ).toEqual(['refreshing=false', 'on-refresh=true']);
});

test('the host hears when the listener comes and goes, and not when only its function changes', () => {
  const { batch, listen, drain } = page();
  drain();
  batch(listen(list, { id: 11 }));
  expect(drain()).not.toContain('on-refresh=true');
  batch(listen(list, null));
  expect(drain()).toContain('on-refresh=null');
  batch(listen(list, { id: 12 }));
  expect(drain()).toContain('on-refresh=true');
});

test('only a scroller tells the host about its listener', () => {
  const { batch, listen, drain } = page();
  drain();
  batch(listen(other, { id: 11 }));
  expect(drain()).not.toContain('on-refresh=true');
});

// The spinner of a pull waits until the host hears the prop. So the answer goes out also with the same value.
test.each([
  ['the app did not set it', null, ['refreshing=false']],
  ['the app set it', true, ['refreshing=true', 'commit', 'refreshing=true']],
])('a pull is answered once, after its commit: %s', async (_, value, told) => {
  const { batch, refreshing, pull, drain } = page();
  drain();
  pull(() => value !== null && batch(refreshing(value)));
  await settle();
  expect(drain()).toEqual([...told, 'commit']);
});

test('a commit between the pull and its answer tells the host nothing', () => {
  const { batch, pull, drain } = page();
  drain();
  pull(() => {
    batch({ op: 'update', id: other, props: { title: 'a' } });
    expect(drain()).toEqual(['commit']);
  });
});

test('a handler that throws still answers the host', () => {
  const { pull, drain } = page();
  drain();
  expect(() =>
    pull(() => {
      throw new Error('no network');
    }),
  ).toThrow('no network');
  expect(drain()).toContain('refreshing=false');
});

test('a scroller that its own handler removed is not answered', () => {
  const { batch, pull, drain } = page();
  drain();
  pull(() => batch({ op: 'remove', id: list }, { op: 'destroy', id: list }));
  expect(drain().filter((write) => write !== 'commit')).toEqual([]);
});

test('a pull reaches its own scroller, not a scroller around it', () => {
  const { batch, listen, pull } = page();
  batch({ op: 'create', id: card, type: 'ScrollView', props: {} }, listen(card, { id: 20 }), {
    op: 'insert',
    id: card,
    parent: list,
  });
  let calls = 0;
  pull(() => calls++, card);
  expect(calls).toBe(1);
});
