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
      'main',
      null,
      h('h2', { id: 'section-title' }, 'Payment Methods'),
      h('section', { role: 'region', 'aria-labelledby': 'section-title' }, h('span', null, 'Visa **** 4242')),
      h('button', null, 'Add card'),
      h('button', null, 'Add bank'),
      h('div', { hidden: true }, h('button', null, 'Hidden action')),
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
  const scrolls: number[] = [];

  function InteractiveBox() {
    const [count, setCount] = useState(0);
    return h(
      'div',
      {
        'data-testid': 'box',
        onKeyDown: (e: any) => keys.push(String(e.key ?? '')),
        onScroll: (e: any) => scrolls.push(Number(e.scrollY ?? e.contentOffset?.y ?? 0)),
        onLayout: (e: any) =>
          layouts.push({
            width: e.width ?? e.nativeEvent?.layout?.width ?? 0,
            height: e.height ?? e.nativeEvent?.layout?.height ?? 0,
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
  assert.equal(scrolls.length, 1);
  assert.equal(layouts.length, 1);

  view.unmount();
  assert.throws(() => harness.fireEvent.press(box), /has been unmounted/);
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
