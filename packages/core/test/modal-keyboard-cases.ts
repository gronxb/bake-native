import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// A page that makes room for the keyboard, and a `<Modal>` that opens over it. The Modal takes the focus, so the
// keyboard closes, and the page behind has to hear it while the Modal is open. Each renderer runs this with the same
// page of its own: a text `K <height>` from `useKeyboardState()`, and a Modal that `api.open` opens. Here the host's
// report is sent by hand. That the Android host sends it once is `KeyboardUnderAModalTest`.

export interface PageProps {
  log(height: number): void;
  api: { open?: () => void };
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((done) => setTimeout(done, 5));
};

export function modalKeyboardCases(renderer: any, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());
  test('the page behind an open Modal gives back the room of the keyboard', async () => {
    const bn: any = createMockHost();
    const listeners = new Map<string, Set<(payload: object) => void>>();
    vi.stubGlobal('__bn', bn);
    vi.stubGlobal('__bakeHostListeners', listeners);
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
    const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child: any) => nodes(child))];
    const shown = () => ({
      page: nodes().find((node) => node.text?.startsWith('K '))?.text,
      modal: nodes().some((node) => node.modalOpen === true),
    });
    const hosts = async (state: 'didShow' | 'didHide', height: number) => {
      const payload = { state, height, targetHeight: height, visible: height > 0, progress: height > 0 ? 1 : 0 };
      for (const tell of listeners.get('__bakeKeyboard') ?? []) tell(payload);
      await settle();
    };
    const heights: number[] = [];
    const api: PageProps['api'] = {};
    try {
      root.render(App, { api, log: (height: number) => heights.at(-1) !== height && heights.push(height) });
      await settle();
      await hosts('didShow', 300);
      expect(shown()).toEqual({ page: 'K 300', modal: false });
      api.open!();
      await settle();
      // The Modal alone changes nothing: the page waits for the host's report.
      expect(shown()).toEqual({ page: 'K 300', modal: true });
      await hosts('didHide', 0);
      expect(shown()).toEqual({ page: 'K 0', modal: true });
      expect(heights).toEqual([0, 300, 0]);
    } finally {
      root.dispose?.();
      signal.dispose();
    }
  });
}
