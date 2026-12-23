import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/focus-removal');

afterEach(() => vi.unstubAllGlobals());

/** Presses `mode` while the field has the focus. The host sends `events` inside the commit, as iOS, or after it. */
async function press(mode: string, events: string[], inside: boolean) {
  const bn = createMockHost();
  vi.stubGlobal('__bn', bn);
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  const signal = createSignalSession(bn);
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child) => nodes(child))];
  const label = (name: string) => nodes().find((node) => node.attrs.get('aria-label') === name);
  const element = (id: number) => ({ id });
  const log: string[] = [];
  const errors: string[] = [];
  const root: any = octaneRenderer.createRoot(
    {
      id: 'native',
      signal,
      events: {
        classify: (name: string) =>
          /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
      },
      getPublicInstance: (_: unknown, id: number) => element(id),
      prepareBatch: (_: unknown, batch: any) => ({
        apply: () => signal.applyBatch(batch, root, element),
        abort() {},
      }),
    } as any,
    { scheduleMicrotask: signal.scheduleAfterCommit },
  );
  signal.setHostContext(root, element);
  // `bake_jsi_dispatch_event` empties the microtask queue after each event, also after one that arrives
  // inside a commit, and it catches and reports what a handler throws.
  const send = (key: number, type: string) => {
    try {
      signal.dispatchFromNative(root, element, null, key, type, 0, type === 'input' ? 'typed' : '');
      while (microtasks.length) microtasks.shift()!();
    } catch (error) {
      errors.push((error as Error).message);
    }
  };
  const turn = () => new Promise((done) => setTimeout(done));
  root.render(App, { log });
  const field = bn.key(label('field'));
  send(field, 'focus');
  await turn();
  const commit = bn.commit;
  let waits = [...events];
  const report = () => {
    const now = waits;
    waits = [];
    for (const type of now) send(field, type);
  };
  bn.commit = () => {
    const result = commit();
    if (inside) report();
    return result;
  };
  send(bn.key(label(mode)), 'press');
  report();
  await turn();
  const state = () =>
    nodes()
      .map((node) => node.text)
      .find((text) => text?.startsWith('State'));
  const first = state();
  send(bn.key(label('again')), 'press');
  await turn();
  const later = state();
  root.unmount();
  signal.dispose();
  return { log, errors, state: first, later };
}

for (const inside of [false, true]) {
  const when = inside ? 'inside the commit' : 'after the commit';
  test('hide in a press, blur ' + when, async () => {
    expect(await press('hide', ['blur'], inside)).toEqual({
      log: ['blur hide'],
      errors: [],
      state: 'State blur 1 change 0',
      later: 'State blur 1 change 0',
    });
  });
  test('hide in a press, change and blur ' + when, async () => {
    expect(await press('hide', ['input', 'blur'], inside)).toEqual({
      log: ['change hide', 'blur hide'],
      errors: [],
      state: 'State blur 1 change 1',
      later: 'State blur 1 change 1',
    });
  });
  test('remove in a press, no blur, as in Chromium with React: ' + when, async () => {
    expect(await press('remove', ['blur'], inside)).toEqual({
      log: [],
      errors: [],
      state: 'State blur 0 change 0',
      later: 'State blur 0 change 0',
    });
  });
}
