import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// An `onLayout` that gives its own box another height on every call (#924). Each renderer runs these cases with the
// same page of its own: `outer` holds `inner`, and the height of a box is the number in its label.

export interface PageProps {
  /** The box whose handler never settles. */
  loops: 'outer' | 'inner';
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
  for (const loops of ['outer', 'inner'] as const)
    for (const waits of [false, true])
      test(`onLayout of the ${loops} box never settles${waits ? ' after an await' : ''}: once per frame`, async () => {
        const bn: any = createMockHost();
        bn.rect = (node: any) => {
          const [, height] = /^\w+ (\d+)$/.exec(node.attrs.get('aria-label') ?? '') ?? [];
          return { x: 0, y: 0, width: height ? 100 : 0, height: Math.min(Number(height ?? 0), END) };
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
        root.render(App, { loops, waits, told } satisfies PageProps);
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
        root.dispose?.();
        signal.dispose();
      });
}
