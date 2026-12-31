import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// What `onLoad` and `onError` of an `<Image>` hear. Each renderer runs these cases with the same page of its
// own: one image 'image' whose handlers call `report(event)`. As in HTML, the size of the file belongs to the
// image element: `naturalWidth` and `naturalHeight` stand on `event.target`, in CSS px, and are 0 without a picture.

export interface ImagePageProps {
  report(event: { type: string; target: { naturalWidth: number; naturalHeight: number } }): void;
}

type Sent = [type: 'load' | 'error', extra?: object | string];

function send(renderer: any, App: unknown, ...reports: Sent[]) {
  const bn: any = createMockHost();
  vi.stubGlobal('__bn', bn);
  const signal = createSignalSession(bn);
  const elements = new Map<number, object>();
  const element = (id: number) => {
    if (!elements.has(id)) elements.set(id, { id });
    return elements.get(id);
  };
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
  const heard: object[] = [];
  const report = (event: any) => {
    const { type, target, currentTarget } = event;
    heard.push({
      type,
      size: [target.naturalWidth, target.naturalHeight],
      sameTarget: target === currentTarget,
      onEvent: ['naturalWidth', 'naturalHeight'].filter((name) => name in event || name in event.nativeEvent),
    });
  };
  root.render(App, { report });
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child: any) => nodes(child))];
  const key = bn.key(nodes().find((node) => node.attrs.get('aria-label') === 'image'));
  for (const [type, extra = ''] of reports) signal.dispatchFromNative(root, element, null, key, type, 0, extra);
  root.dispose?.();
  root.unmount?.();
  signal.dispose();
  return heard;
}

const heard = (type: string, ...size: number[]) => ({ type, size, sameTarget: true, onEvent: [] });

export function imageLoadCases(renderer: unknown, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());
  test('onLoad reads the size of the file from event.target', () => {
    expect(send(renderer, App, ['load', { naturalWidth: 60, naturalHeight: 40 }])).toEqual([heard('load', 60, 40)]);
  });
  test('the size arrives the same from a host that sends JSON text', () => {
    expect(send(renderer, App, ['load', '{"naturalWidth":60,"naturalHeight":40}'])).toEqual([heard('load', 60, 40)]);
  });
  test('a second picture in the same image has its own size', () => {
    const reports: Sent[] = [
      ['load', { naturalWidth: 60, naturalHeight: 40 }],
      ['load', { naturalWidth: 7, naturalHeight: 9 }],
    ];
    expect(send(renderer, App, ...reports)).toEqual([heard('load', 60, 40), heard('load', 7, 9)]);
  });
  test('an image that failed has no size, also after one that loaded', () => {
    const reports: Sent[] = [
      ['load', { naturalWidth: 60, naturalHeight: 40 }],
      ['error', { error: 'not found' }],
    ];
    expect(send(renderer, App, ...reports)).toEqual([heard('load', 60, 40), heard('error', 0, 0)]);
  });
}
