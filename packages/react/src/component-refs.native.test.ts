// The refs of ScrollView, CustomView and a view of defineCustomView, as in Octane.
import { expect, test } from 'vitest';
import { nativeHost } from '../test/native-host.ts';

(globalThis as any).__BAKE_TARGET__ = 'ios';
const { createElement: h } = await import('react');
const { createMockHost } = await import('@bake-native/core/host');
const { CustomView, defineCustomView, ScrollView } = (await import('./components.js')) as any;
const Named = defineCustomView({ name: 'ref-test-view' });

function page() {
  const host: any = createMockHost();
  host.platform = 'ios';
  return nativeHost(host);
}

test('the handle of a ScrollView stays the same until `horizontal` changes', () => {
  const { render } = page();
  const given: any[] = [];
  const ref = (handle: object | null) => void given.push(handle);
  render(h(ScrollView, { ref }));
  render(h(ScrollView, { ref, testID: 'again' }));
  expect(given).toHaveLength(1);
  render(h(ScrollView, { ref, horizontal: true }));
  expect(given.map(Boolean)).toEqual([true, false, true]);
  expect(given[2]).not.toBe(given[0]);
  expect(given[2].getScrollableNode()).toHaveProperty('id');
  render(null);
  expect(given.map(Boolean)).toEqual([true, false, true, false]);
});

for (const [name, View] of [
  ['CustomView', CustomView],
  ['view of defineCustomView', Named],
])
  test(`the ref of a ${name} gives the element`, () => {
    const { render } = page();
    const ref: { current: any } = { current: null };
    render(h(View, { ref, customTypeId: 201 }));
    expect(ref.current).toHaveProperty('id');
    render(null);
    expect(ref.current).toBeNull();
  });
