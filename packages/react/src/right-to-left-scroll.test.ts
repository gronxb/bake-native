// What scrolls sideways counts `scrollLeft` from 0 down in a right-to-left box (CSSOM View §6).
import { expect, onTestFinished, test, vi } from 'vitest';
import { createElement as h, createRef } from 'react';
import { ScrollView, SectionList, type ScrollViewHandle, type SectionListHandle } from './index.js';
import { reactRenderer } from './native-reconciler.js';
import '../../core/src/bake-prelude.js';

function mount(direction: string, flexDirection = 'row') {
  const commands: any[] = [];
  const scrollTo = vi.fn();
  vi.stubGlobal('getComputedStyle', () => ({ direction, flexDirection }));
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name: string) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => ({ id, scrollTo, scrollHeight: 500, scrollWidth: 800, clientWidth: 200 }),
    prepareBatch: (_, batch) => ({ apply: () => commands.push(...batch.commands) }),
  });
  onTestFinished(() => {
    root.dispose();
    vi.unstubAllGlobals();
  });
  return { root, commands, scrollTo };
}

for (const [direction, sign] of [
  ['ltr', 1],
  ['rtl', -1],
] as const) {
  test(`scrollToEnd of a horizontal ScrollView goes to the end, ${direction}`, () => {
    const { root, scrollTo } = mount(direction);
    const ref = createRef<ScrollViewHandle>();
    root.render(() => h(ScrollView, { ref, horizontal: true }), {});
    ref.current!.scrollToEnd({ animated: false });
    expect(scrollTo).toHaveBeenCalledWith({ left: sign * 800, top: 0, behavior: 'auto' });
  });

  test(`a horizontal SectionList shows the rows at the offset, ${direction}`, () => {
    const { root, commands, scrollTo } = mount(direction);
    const ref = createRef<SectionListHandle>();
    const renderItem = vi.fn(({ item }) => h('span', null, item));
    const onEndReached = vi.fn();
    const sections = [{ data: Array.from({ length: 1000 }, (_, i) => i) }];
    root.render(
      () => h(SectionList, { ref, horizontal: true, sections, renderItem, estimatedItemSize: 50, onEndReached }),
      {},
    );
    renderItem.mockClear();
    const scroll = commands.find((c) => c.type === 'scroll').listener.id;
    root.dispatchEvent(scroll, {
      nativeEvent: {
        contentOffset: { x: sign * 49800 },
        contentSize: { width: 50000 },
        layoutMeasurement: { width: 200 },
      },
    });
    expect(renderItem).toHaveBeenCalledWith({ item: 999, index: 999, section: sections[0] });
    expect(onEndReached).toHaveBeenCalledWith({ distanceFromEnd: 0 });
    ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex: 500, animated: false });
    expect(scrollTo).toHaveBeenLastCalledWith({ left: sign * 25000, top: 0, behavior: 'auto' });
  });
}

// Chromium 159.0.8154.6: rows of 200, 100 and 300 px in a box of 200 px. `onLayout` tells the left edge of a row in its
// parent, which is the box, or the content container as wide as the content.
for (const [direction, wrapped, lefts, wants] of [
  ['ltr', false, [0, 200, 300], [0, 200, 300]],
  ['rtl', false, [0, -100, -400], [0, -200, -300]],
  ['ltr', true, [0, 200, 300], [0, 200, 300]],
  ['rtl', true, [600, 500, 200], [0, -200, -300]],
] as const) {
  test(`scrollToLocation goes to a measured row, ${direction}${wrapped ? ', in a content container' : ''}`, () => {
    const { root, commands, scrollTo } = mount(direction);
    const ref = createRef<SectionListHandle>();
    const renderItem = ({ item }: { item: number }) => h('span', null, item);
    const contentContainerStyle = wrapped ? { paddingTop: 1 } : undefined;
    root.render(
      () =>
        h(SectionList, { ref, horizontal: true, sections: [{ data: [1, 2, 3] }], renderItem, contentContainerStyle }),
      {},
    );
    const layouts = commands.filter((c) => /layout/i.test(c.type) && c.listener).map((c) => c.listener.id);
    expect(layouts).toHaveLength(3);
    [200, 100, 300].forEach((width, i) => root.dispatchEvent(layouts[i], { x: lefts[i], y: 0, width, height: 40 }));
    const reached = [0, 1, 2].map((itemIndex) => {
      ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex, animated: false });
      return scrollTo.mock.lastCall![0].left + 0;
    });
    expect(reached).toEqual(wants);
  });
}

test.each([
  ['ltr', 'row-reverse', -800],
  ['rtl', 'row-reverse', 800],
])('scrollToEnd goes to the end that a reversed row has, %s', (direction, flexDirection, left) => {
  const { root, scrollTo } = mount(direction, flexDirection);
  const ref = createRef<ScrollViewHandle>();
  root.render(() => h(ScrollView, { ref, horizontal: true, style: { flexDirection: 'row-reverse' } }), {});
  ref.current!.scrollToEnd({ animated: false });
  expect(scrollTo).toHaveBeenCalledWith({ left, top: 0, behavior: 'auto' });
});
