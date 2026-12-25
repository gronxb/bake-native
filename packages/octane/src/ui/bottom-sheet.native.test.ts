import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { createTestRoot } from '../../test/host-commands.js';
import { loadPrimitives } from '../../test/native-templates.ts';
import { octaneRenderer } from '../octane-renderer.js';

// The React version: packages/react/src/ui/bottom-sheet.native.test.ts.
test('preventDismiss holds an open BottomSheet against Back, Escape and a press outside, and frees it again', async () => {
  const { BottomSheet } = await loadPrimitives('android', 'ui/elements');
  const bn = createMockHost();
  const signal = createSignalSession(bn);
  const element = (id) => ({ id });
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      signal,
      events: {
        classify: (name) =>
          /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
      },
      getPublicInstance: (_, id) => element(id),
      prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, element), abort() {} }),
    },
    { scheduleMicrotask: queueMicrotask },
  );
  onTestFinished(() => {
    root.unmount();
    signal.dispose();
  });
  signal.setHostContext(root, element);
  const asked: boolean[] = [];
  const show = (props) =>
    root.render(BottomSheet, { isPresented: true, onIsPresentedChange: (v) => asked.push(v), ...props });
  const modal = () => bn.root().children[0];
  // What Back and Escape send, and what a press outside sends. Back has to count as handled: an unhandled one
  // leaves the page below the sheet.
  const tryAll = () => {
    assert.equal(signal.dispatchFromNative(root, element, null, 0, 'closerequest', 0, ''), 1);
    signal.dispatchFromNative(root, element, null, bn.key(modal()), 'pressoutside', 0, '');
    return asked.splice(0);
  };

  show({});
  assert.deepEqual(tryAll(), [false, false], 'without the prop each way asks to close');
  show({ preventDismiss: true });
  assert.deepEqual(tryAll(), [], 'the sheet is held');
  assert.equal(modal().modalOpen, true);
  show({ preventDismiss: false });
  assert.deepEqual(tryAll(), [false, false], 'free again');
  show({ preventDismiss: true, isPresented: false });
  assert.equal(bn.root().children.length, 0, 'the app closes a held sheet itself');
});

test('on iOS preventDismiss is the interactiveDismissDisabled of SwiftUI, and only when the app passes it', async () => {
  const { SheetInHost } = await loadPrimitives('ios', '../test/sheet-in-host');
  const modifiers = (props) => {
    const { root, commands } = createTestRoot();
    root.render(SheetInHost, { isPresented: true, onIsPresentedChange() {}, ...props });
    root.unmount();
    return commands
      .filter((c) => c.op === 'create' && c.type === 'swiftui-vstack')
      .map((c) => c.props.modifiers)
      .find((list) => list.some((m) => m.$type === 'padding')); // the sheet's own, not the Host's
  };
  const plain = modifiers({});
  assert.ok(!plain.some((m) => m.$type === 'interactiveDismissDisabled'));
  // The modifier stays in the list while the value changes. SwiftUI would build the field anew, and take its focus,
  // when a modifier comes or goes.
  for (const [preventDismiss, value] of [
    [true, true],
    [false, false],
    [undefined, false],
  ]) {
    assert.deepEqual(modifiers({ preventDismiss }), [...plain, { $type: 'interactiveDismissDisabled', value }]);
  }
});
