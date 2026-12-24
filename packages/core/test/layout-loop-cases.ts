import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';
import { HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT } from '../src/signal/style-keys.js';

// An `onLayout` that gives its own box another height on every call (#924). Each renderer runs these cases with the
// same page of its own: `outer` holds `inner`, and the height of a box is the number in its label.

export interface PageProps {
  /** The box whose handler never settles. */
  loops: 'outer' | 'inner' | 'none';
  /** Whether that handler sets its state after an `await`. */
  waits: boolean;
  told(box: string, height: number): void;
}

/** A handler that never lets a task run must fail, not block the run. */
const END = 200;

/**
 * `taskAfterAwait`: the renderer commits a state update after an `await` in a task of its own. Such a commit waits for
 * the next frame too, but it is not reported as a loop.
 */
export function layoutLoopCases(renderer: any, App: unknown, { taskAfterAwait = false } = {}) {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const mount = (props: Omit<PageProps, 'told'>) => {
    /** What the host adds to every box, without a commit of JavaScript. */
    const host = { grown: 0 };
    const bn: any = createMockHost();
    bn.rect = (node: any) => {
      const [, height] = /^\w+ (\d+)$/.exec(node.attrs.get('aria-label') ?? '') ?? [];
      return { x: 0, y: 0, width: height ? 100 : 0, height: height ? Math.min(Number(height), END) + host.grown : 0 };
    };
    const frames: (() => void)[] = [];
    vi.stubGlobal('__bn', bn);
    vi.stubGlobal('requestAnimationFrame', (work: () => void) => frames.push(work));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const signal: any = createSignalSession(bn);
    const element = (id: number) => ({ id });
    const root = renderer.createRoot(
      {
        id: 'native',
        signal,
        updates: { classify: () => 'update' },
        hasPublicInstance: () => true,
        events: {
          classify: (name: string) =>
            /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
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
    const calls: string[] = [];
    const settle = () => new Promise((done) => setTimeout(done, 5));
    const told = (box: string, height: number) => void calls.push(`${box} ${height}`);
    root.render(App, { ...props, told } satisfies PageProps);
    const close = () => {
      root.dispose?.();
      signal.dispose();
    };
    return { bn, host, signal, root, element, frames, error, calls, settle, close };
  };

  // Every other case may set the bit by hand or call the event itself. This one goes the way of an app (#901).
  test('onLayout of a View asks the host for its boxes, and hears of a change that only the host made', async () => {
    const { bn, host, signal, root, element, calls, settle, close } = mount({ loops: 'none', waits: false });
    await settle();
    expect(calls.sort()).toEqual(['inner 40', 'outer 40']);
    calls.length = 0;
    host.grown = 7;
    const watched: string[] = [];
    const walk = (node: any) => {
      // `onLayout` tells the place inside the parent, so it does not ask for the place in the page.
      const asked = node.handlers & (HANDLER_LAYOUT | HANDLER_PARENT_LAYOUT);
      if (asked === HANDLER_PARENT_LAYOUT) watched.push(node.attrs.get('aria-label'));
      node.children.forEach(walk);
    };
    walk(bn.root());
    expect(watched, 'the boxes whose changes the host reports').toEqual(['outer 40', 'inner 40']);
    signal.dispatchFromNative(root, element, null, 0, 'layout', 0, '');
    expect(calls.sort()).toEqual(['inner 47', 'outer 47']);
    close();
  });
  for (const loops of ['outer', 'inner'] as const)
    for (const waits of [false, true])
      test(`onLayout of the ${loops} box never settles${waits ? ' after an await' : ''}: once per frame`, async () => {
        const { frames, error, calls, settle, close } = mount({ loops, waits });
        await settle();
        expect(calls.length).toBeLessThanOrEqual(3);
        for (let n = 0; n < 4; n++) {
          const before = Number(
            calls
              .filter((call) => call.startsWith(loops))
              .at(-1)!
              .split(' ')[1],
          );
          calls.length = 0;
          error.mockClear();
          for (const work of frames.splice(0)) work();
          await settle();
          expect(calls).toEqual([`${loops} ${before + 1}`]);
          const loop = ['ResizeObserver loop completed with undelivered notifications.'];
          expect(error.mock.calls).toEqual(waits && taskAfterAwait ? [] : [loop]);
        }
        close();
      });
}
