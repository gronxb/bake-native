// The ref of a TextInput moves the focus through the session, as in React (packages/react/src/primitives.focus.test.ts).
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/text-input-ref');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

afterEach(() => vi.unstubAllGlobals());

function mount(props: { field: unknown; multiline: boolean; shown: boolean }) {
  const host: any = createMockHost();
  host.platform = 'ios';
  vi.stubGlobal('__bn', host);
  const session: any = createSignalSession(host);
  const element = (id: number) => ({ id, focus: () => session.focus(id), blur: () => session.blur(id) });
  const root: any = octaneRenderer.createRoot(
    {
      id: 'native',
      signal: session,
      updates: { classify: () => 'update' },
      hasPublicInstance: () => true,
      events: { classify: () => null },
      getPublicInstance: (_: unknown, id: number) => element(id),
      prepareBatch: (_: unknown, batch: object) => ({
        apply: () => session.applyBatch(batch, root, element),
        abort() {},
      }),
    },
    { scheduleMicrotask: session.scheduleAfterCommit },
  );
  session.setHostContext(root, element);
  root.render(App, props);
  return {
    render: (next: object) => root.render(App, { ...props, ...next }),
    label: () => session.nodes.get(session.activeElementId)?.props['aria-label'],
    async commits(run: () => void) {
      await settle();
      const before = host._stats.commits;
      run();
      await settle();
      return host._stats.commits - before;
    },
    end() {
      root.dispose?.();
      session.dispose();
    },
  };
}

for (const multiline of [false, true]) {
  test(`the ref of a TextInput with multiline ${multiline} focuses and blurs that field, with one commit each`, async () => {
    const field: { current: any } = { current: null };
    const page = mount({ field, multiline, shown: true });
    try {
      await settle();
      assert.ok(field.current, 'the ref is set');
      expect(await page.commits(() => field.current.focus())).toBe(1);
      expect(page.label()).toBe('field');
      expect(await page.commits(() => field.current.focus())).toBe(0);
      expect(await page.commits(() => field.current.blur())).toBe(1);
      expect(page.label()).toBeUndefined();
      expect(await page.commits(() => field.current.blur())).toBe(0);
    } finally {
      page.end();
    }
  });
}

test('the ref of a TextInput is null again when the field leaves, and a function gets both values', async () => {
  const seen: string[] = [];
  const page = mount({
    field: (value: unknown) => void seen.push(value ? 'field' : 'null'),
    multiline: false,
    shown: true,
  });
  try {
    await settle();
    expect(seen).toEqual(['field']);
    page.render({ shown: false });
    await settle();
    expect(seen).toEqual(['field', 'null']);
  } finally {
    page.end();
  }
});
