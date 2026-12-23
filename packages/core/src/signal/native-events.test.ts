import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from './mock-host.js';

afterEach(() => vi.unstubAllGlobals());

const A = 'https://example.com/a.svg';
const B = 'https://example.com/b.svg';

/** An image with source A and a text field, in a development bundle. */
async function open() {
  vi.stubGlobal('__BAKE_DEV__', true);
  vi.resetModules();
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  const fetched: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url);
    return { ok: false };
  });
  const { createSignalSession } = await import('./signal-driver.js');
  const bn = createMockHost();
  let inCommit: null | (() => void) = null;
  const commit = bn.commit;
  bn.commit = () => {
    const result = commit();
    const work = inCommit;
    inCommit = null;
    work?.();
    return result;
  };
  const session = createSignalSession(bn);
  const log: string[] = [];
  const names = ['load', 'focus'];
  const root = { dispatchEvent: (id: number) => log.push(names[id]) };
  const batch = (commands: object[], work: null | (() => void) = null) => {
    inCommit = work;
    session.applyBatch({ commands }, root, (id: number) => ({ id }));
    log.push('commit');
  };
  const listen = (id: number, type: string) => ({ op: 'event', id, type, listener: { id: names.indexOf(type) } });
  const source = (src: string) => ({ op: 'update', id: 1, props: { src } });
  batch([
    { op: 'create', id: 1, type: 'Image', props: { src: A } },
    { op: 'create', id: 2, type: 'TextInput' },
    ...[1, 2].map((id) => ({ op: 'insert', id, parent: null })),
    listen(1, 'load'),
    listen(2, 'focus'),
  ]);
  log.length = 0;
  return {
    fetched,
    log,
    batch,
    source,
    send: (id: number, type: string) =>
      session.dispatchFromNative(root, (id: number) => ({ id }), null, session.getHandle(id)._key, type, 0, ''),
    drain: () => {
      while (microtasks.length) microtasks.shift()!();
    },
  };
}
const other = { op: 'update', id: 2, props: { style: { opacity: 0.5 } } };

test('in development an image and a field report in a commit: the app hears both after it, and the file is checked', async () => {
  const { fetched, log, batch, send, drain } = await open();
  batch([other], () => {
    send(1, 'load');
    send(2, 'focus');
    expect(log).toEqual([]);
  });
  drain();
  expect(log).toEqual(['commit', 'load', 'focus']);
  expect(fetched).toEqual([A]);
});

test('the file that loaded in a commit is checked, also when the next commit replaces it before the app hears of it', async () => {
  const { fetched, log, batch, source, send, drain } = await open();
  batch([other], () => send(1, 'load'));
  batch([source(B)]);
  drain();
  expect(log).toEqual(['commit', 'commit', 'load']);
  expect(fetched).toEqual([A]);
});
