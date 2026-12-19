import assert from 'node:assert/strict';
import { createElement as h, useState } from 'react';
import { afterEach, test } from 'vitest';
import { hasNative, invoke } from '../native.js';
import { reactRenderer } from '../../../react/src/native-reconciler.js';
import { createTestHarness } from './index.js';

const harness = createTestHarness(reactRenderer, {
  resolveRenderTarget(element: any) {
    const Wrapper = () => element;
    return { Component: Wrapper, props: {} };
  },
});

afterEach(harness.cleanup);

test('queries handle RegExp, exact: false, aria-labelledby, getAllBy*, queryBy* ambiguity, and hidden nodes', () => {
  const view = harness.render(
    h(
      'View',
      { role: 'main' },
      h('Text', { id: 'section-title', role: 'heading' }, 'Payment Methods'),
      h('View', { role: 'region', 'aria-labelledby': 'section-title' }, h('Text', null, 'Visa **** 4242')),
      h('View', { role: 'button' }, h('Text', null, 'Add card')),
      h('View', { role: 'button' }, h('Text', null, 'Add bank')),
      h('View', { hidden: true }, h('View', { role: 'button' }, h('Text', null, 'Hidden action'))),
    ),
  );

  // aria-labelledby resolves accessible name from referenced heading
  const region = view.getByRole('region', { name: 'Payment Methods' });
  assert.equal(region.accessibleName, 'Payment Methods');

  // RegExp & partial matching
  assert.equal(view.getByText(/visa/i).textContent, 'Visa **** 4242');
  assert.equal(view.getByText('4242', { exact: false }).textContent, 'Visa **** 4242');

  // Multiple matches: getAllByRole returns all, queryByRole throws on ambiguity
  assert.equal(view.getAllByRole('button').length, 2);
  assert.throws(() => view.queryByRole('button'), /Found multiple elements \(2\)/);

  // Hidden elements excluded by default, found when `{ hidden: true }`
  assert.equal(view.queryByRole('button', { name: 'Hidden action' }), null);
  assert.equal(view.getByRole('button', { name: 'Hidden action', hidden: true }).hidden, true);
});

test('fireEvent supports keyDown, scroll, layout geometry updates, and rejects unmounted targets', () => {
  const keys: string[] = [];
  const layouts: { width: number; height: number }[] = [];
  const scrolls: { top: number; offsetY: number }[] = [];

  function InteractiveBox() {
    const [count, setCount] = useState(0);
    return h(
      'View',
      {
        'data-testid': 'box',
        onKeyDown: (e: any) => keys.push(String(e.key ?? '')),
        onScroll: (e: any) =>
          scrolls.push({ top: Number(e.scrollTop ?? 0), offsetY: Number(e.nativeEvent?.contentOffset?.y ?? 0) }),
        onLayout: (e: any) =>
          layouts.push({
            width: Number(e.nativeEvent?.layout?.width ?? 0),
            height: Number(e.nativeEvent?.layout?.height ?? 0),
          }),
        onClick: () => setCount((c) => c + 1),
      },
      `Clicks: ${count}`,
    );
  }

  const view = harness.render(h(InteractiveBox));
  const box = view.getByTestId('box');

  harness.fireEvent.keyDown(box, { key: 'Enter' });
  harness.fireEvent.scroll(box, { scrollY: 120 });
  harness.fireEvent.layout(box, { x: 10, y: 20, width: 320, height: 180 });

  assert.deepEqual(keys, ['Enter']);
  assert.deepEqual(scrolls, [{ top: 120, offsetY: 120 }]);
  assert.deepEqual(layouts, [{ width: 320, height: 180 }]);

  view.unmount();
  assert.throws(() => harness.fireEvent.press(box), /has been unmounted/);
});

test('focus is exclusive, controlled switches reject unapplied toggles, and cleanup restores LIFO & throw globals', () => {
  // 1. Throw during initial render must still restore globals.
  const prevPlat = (globalThis as any).__bnPlatform;
  function Boom(): any {
    throw new Error('render boom');
  }
  assert.throws(() => harness.render(h(Boom), { platform: 'android' }), /render boom/);
  assert.equal((globalThis as any).__bnPlatform, prevPlat);

  // 2. Focus moves exclusively between inputs and controlled Switch keeps prop value when handler ignores change.
  const view = harness.render(
    h(
      'View',
      null,
      h('TextInput', { 'data-testid': 'a' }),
      h('TextInput', { 'data-testid': 'b' }),
      h('Switch', { 'data-testid': 'sw', value: false, onChange: () => {} }),
    ),
    { platform: 'android' },
  );
  const a = view.getByTestId('a');
  const b = view.getByTestId('b');
  harness.fireEvent.focus(a);
  assert.equal(a.focused, true);
  assert.equal(b.focused, false);
  harness.fireEvent.focus(b);
  assert.equal(a.focused, false);
  assert.equal(b.focused, true);

  const sw = view.getByTestId('sw');
  harness.fireEvent.change(sw, true);
  assert.equal(sw.checked, false);

  // 3. Nested render + LIFO cleanup restores original globals and deletes __bakeHostListeners.
  harness.render(h('View', null, 'second'), { platform: 'ios' });
  harness.cleanup();
  assert.equal((globalThis as any).__bnPlatform, prevPlat);
  assert.equal((globalThis as any).__bakeHostListeners, undefined);
});

test('mockNativeModule validates inputs, restores cleanly, and supports waitFor timeout rejection', async () => {
  assert.throws(() => harness.mockNativeModule('', {}), /non-empty string/);
  assert.throws(() => harness.mockNativeModule('Bad', 123 as any), /must be an object or null/);

  const mod = harness.mockNativeModule('Storage', {
    getItem: (k: string) => `val:${k}`,
  });
  assert.equal(hasNative('Storage'), true);
  assert.equal(invoke('Storage', 'getItem', 'token'), 'val:token');
  assert.deepEqual(mod.calls.getItem, [['token']]);

  mod.restore();
  assert.equal(hasNative('Storage'), false);

  await assert.rejects(
    () =>
      harness.waitFor(
        () => {
          throw new Error('still pending');
        },
        { timeout: 30, interval: 5 },
      ),
    /still pending/,
  );
});
