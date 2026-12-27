import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createElement as h } from 'react';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { reactRenderer } from '../native-reconciler.js';
import { DirectHost } from '../host-target.js';
import * as elements from './elements.js';
import * as swift from './swift-host.js';

const events = {
  classify: (name) => (/^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null),
};

// The Octane version: packages/octane/src/ui/bottom-sheet.native.test.ts.
test('preventDismiss holds an open BottomSheet against Back, Escape and a press outside, and frees it again', () => {
  const bn = createMockHost();
  const signal = createSignalSession(bn);
  const element = (id) => ({ id });
  const root = reactRenderer.createRoot({
    id: 'native',
    events,
    prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, element) }),
    getPublicInstance: (_, id) => element(id),
  });
  onTestFinished(() => {
    root.dispose();
    signal.dispose();
  });
  signal.setHostContext(root, element);
  const asked: boolean[] = [];
  const Sheet = (props) =>
    h(
      DirectHost.Provider,
      { value: true },
      h(elements.BottomSheet, { isPresented: true, onIsPresentedChange: (v) => asked.push(v), ...props }),
    );
  const show = (props) => root.render(Sheet, props);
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

test('on iOS preventDismiss is the interactiveDismissDisabled of SwiftUI, and only when the app passes it', () => {
  const modifiers = (props) => {
    const root = reactRenderer.createRoot({ id: 'native', events });
    const sheet = () =>
      h(swift.Host, null, h(swift.BottomSheet, { isPresented: true, onIsPresentedChange() {}, ...props }, 'Body'));
    const { commands } = root.prepare(sheet, {}).batch;
    root.dispose();
    const lists = commands.filter((c) => c.type === 'swiftui-vstack').map((c) => c.props.modifiers);
    return lists.find((list) => list.some((m) => m.$type === 'padding')); // the sheet's own, not the Host's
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
