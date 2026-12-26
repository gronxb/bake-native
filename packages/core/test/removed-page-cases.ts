import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// Whether JavaScript lets go of a page that the app removed (#547). The native memory of a node goes when the garbage
// collector finds its handle, so whatever the renderer or core still holds stays. Each renderer runs these cases with
// the same app: a home page with the button 'open', and with `open` a page of `ROWS` rows and the button 'close'. Then the
// app is idle: it renders nothing more.

export const ROWS = 50;

setFlagsFromString('--expose-gc');
const collect: () => void = runInNewContext('gc');

function mount(renderer: any, App: unknown) {
  const bn: any = createMockHost();
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('__bn', bn);
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  const signal = createSignalSession(bn);
  const element = (id: number) => ({ id });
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
  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) {
      while (microtasks.length) microtasks.shift()!();
      await new Promise((done) => setTimeout(done, 1));
    }
  };
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child: any) => nodes(child))];
  const press = async (label: string) => {
    const key = bn.key(nodes().find((node) => node.attrs.get('aria-label') === label));
    signal.dispatchFromNative(root, element, null, key, 'press', 0, '');
    await settle();
  };
  return { root, nodes, press, settle, render: () => root.render(App, {}) };
}

/** Opens and closes the page, and says how many of its handles are still held. */
async function heldAfterClose(app: ReturnType<typeof mount>) {
  const before = new Set(app.nodes());
  await app.press('open');
  const page = app
    .nodes()
    .filter((node) => !before.has(node))
    .map((node) => new WeakRef<object>(node));
  before.clear();
  expect(page.length).toBeGreaterThan(ROWS);
  await app.press('close');
  expect(app.nodes().length).toBeLessThan(ROWS);
  // A WeakRef keeps its target until the current job ends.
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((done) => setTimeout(done, 1));
    collect();
  }
  return page.filter((ref) => ref.deref()).length;
}

export function removedPageCases(renderer: any, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());

  test('an idle app holds no node of a page that it removed', async () => {
    const app = mount(renderer, App);
    app.render();
    await app.settle();
    const held = [];
    for (let round = 0; round < 3; round++) held.push(await heldAfterClose(app));
    app.root.dispose?.();
    expect(held).toEqual([0, 0, 0]);
  });
}
