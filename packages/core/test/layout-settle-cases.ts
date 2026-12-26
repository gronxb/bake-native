import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// An app that writes the box from `onLayout` into its state, in a row whose width changes: three `flex: 1` columns, and
// a box in the middle of the second one. Each renderer runs these cases with the same page of its own. The label of the
// row is "row <width>", that of the box "box <width> <what onLayout told>".

export interface PageProps {
  told(box: string): void;
  /** Gives the test the setter of the width. */
  ready(setWidth: (width: number) => void): void;
}

const SCALE = 2.625;
const f = Math.fround;

/** Taffy's `f32` calculation in device pixels. A third of a width is no whole unit, so its last bits are noise. */
function columns(width: number) {
  const row = f(Math.trunc(width * SCALE * 64) / 64);
  const box = f(20 * SCALE);
  const column = f(row * f(1 / 3));
  const inside = f(f(column - box) / 2);
  const left = f(f(400 * SCALE - row) / 2);
  const css = (device: number) => f(device / SCALE);
  return { inParent: css(inside), inPage: css(f(f(left + column) + inside)), size: css(box) };
}

/** `mount(true)` has a wrong host: its box has other last bits after every commit. */
export function layoutSettleCases(renderer: any, App: unknown) {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const mount = async (noise = false) => {
    const bn: any = createMockHost();
    const label = (node: any): string => node.attrs.get('aria-label') ?? '';
    let commits = 0;
    const commit = bn.commit;
    bn.commit = () => {
      commits += 1;
      return commit();
    };
    const read = (place: 'inParent' | 'inPage') => (node: any) => {
      const [, name, width] = /^(row|box) ([\d.]+)/.exec(label(node)) ?? [];
      if (name !== 'box') return { x: 0, y: 0, width: name ? Number(width) : 0, height: name ? 50 : 0 };
      const at = columns(Number(width));
      const off = noise && commits % 2 ? 2 ** -17 : 0;
      return { x: at[place] + off, y: 0, width: at.size, height: at.size };
    };
    bn.rect = bn.localRect = read('inPage');
    bn.layoutFrame = read('inParent');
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
    let setWidth = (_: number) => {};
    root.render(App, {
      told: (box) => void calls.push(box),
      ready: (set) => void (setWidth = set),
    } satisfies PageProps);
    const settle = () => new Promise((done) => setTimeout(done, 5));
    await settle();
    return {
      calls,
      error,
      resize: async (width: number) => {
        setWidth(width);
        await settle();
      },
      /** The next frame, and a commit that only the host makes. */
      frame: async () => {
        for (const work of frames.splice(0)) work();
        signal.dispatchFromNative(root, element, null, 0, 'layout', 0, '');
        await settle();
      },
      shown: () => {
        const nodes = (node: any): any[] => [node, ...node.children.flatMap(nodes)];
        return nodes(bn.root())
          .map(label)
          .find((text) => text.startsWith('box'));
      },
      close() {
        root.dispose?.();
        signal.dispose();
      },
    };
  };

  test('an app that keeps the box from onLayout in its state hears nothing more after the last new width', async () => {
    const { calls, error, resize, frame, shown, close } = await mount();
    let width = 0;
    for (let step = 1; step <= 40; step++) {
      width = 120 + ((step * 73) % 200) + (step % 10) / 10;
      calls.length = 0;
      await resize(width);
      await frame();
      expect(calls, `width ${width}`).toHaveLength(1);
    }
    const at = columns(width);
    const last = [at.inParent, 0, at.size, at.size].join();
    expect(calls).toEqual([last]);
    calls.length = 0;
    for (let n = 0; n < 10; n++) await frame();
    expect(calls).toEqual([]);
    expect(shown()).toBe(`box ${width} ${last}`);
    expect(error).not.toHaveBeenCalled();
    close();
  });

  test('the check above sees a host whose box has other last bits after every commit', async () => {
    const { calls, resize, frame, close } = await mount(true);
    await resize(133.3);
    calls.length = 0;
    for (let n = 0; n < 10; n++) await frame();
    expect(calls.length).toBeGreaterThanOrEqual(10);
    close();
  });
}
