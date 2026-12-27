// What scrolls sideways counts `scrollLeft` from 0 down in a right-to-left box (CSSOM View §6).
import { expect, onTestFinished, test, vi } from 'vitest';
import { createElement as h, createRef } from 'react';
import { ScrollView, SectionList, type ScrollViewHandle, type SectionListHandle } from './index.js';
import { reactRenderer } from './native-reconciler.js';
import '../../core/src/bake-prelude.js';

function mount(direction: string) {
  const commands: any[] = [];
  const scrollTo = vi.fn();
  vi.stubGlobal('getComputedStyle', () => ({ direction }));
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
