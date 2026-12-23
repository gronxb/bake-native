import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { createElement as h, useState } from 'react';
import { Pressable, Text, TextInput, View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The same page and cases as `focus-removal.native.test.ts` of Octane.
function App({ log }: { log: string[] }) {
  const [mode, setMode] = useState('');
  const [blurs, setBlurs] = useState(0);
  const [changes, setChanges] = useState(0);
  const onBlur = () => (log.push('blur ' + mode), setBlurs((n) => n + 1));
  const onChange = () => (log.push('change ' + mode), setChanges((n) => n + 1));
  return h(
    View,
    null,
    ['hide', 'remove', 'again'].map((to) =>
      h(Pressable, { key: to, accessibilityLabel: to, onPress: () => setMode(to) }, h(Text, null, to)),
    ),
    h(Text, null, 'State blur ' + blurs + ' change ' + changes),
    mode !== 'remove' &&
      h(
        View,
        { style: { display: mode === 'hide' ? 'none' : 'flex' } },
        h(TextInput, { accessibilityLabel: 'field', onBlur, onChangeText: onChange }),
      ),
  );
}

afterEach(() => vi.unstubAllGlobals());

/** Presses `mode` while the field has the focus. The host sends `events` inside the commit, as iOS, or after it. */
async function press(mode: string, events: string[], inside: boolean) {
  const bn = createMockHost();
  vi.stubGlobal('__bn', bn);
  const signal = createSignalSession(bn);
  const nodes = (node = bn.root()): any[] => [node, ...node.children.flatMap((child) => nodes(child))];
  const label = (name: string) => nodes().find((node) => node.attrs.get('aria-label') === name);
  const element = (id: number) => ({ id });
  const log: string[] = [];
  const errors: string[] = [];
  const root: any = reactRenderer.createRoot(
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
      prepareBatch: (_: unknown, batch: any) => ({
        apply: () => signal.applyBatch(batch, root, element),
        abort() {},
      }),
    } as any,
    { scheduleMicrotask: signal.scheduleAfterCommit },
  );
  signal.setHostContext(root, element);
  // `bake_jsi_dispatch_event` catches what the handler throws and reports it.
  const send = (key: number, type: string) => {
    try {
      signal.dispatchFromNative(root, element, null, key, type, 0, type === 'input' ? 'typed' : '');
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
  root.dispose();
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
