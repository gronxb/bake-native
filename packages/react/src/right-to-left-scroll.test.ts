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
    const renderItem = () => h('span');
    const contentContainerStyle = wrapped ? { paddingTop: 1 } : undefined;
    root.render(
      () =>
        h(SectionList, { ref, horizontal: true, sections: [{ data: [1, 2, 3] }], renderItem, contentContainerStyle }),
      {},
    );
    const layouts = commands.filter((c) => /layout/i.test(c.type) && c.listener).map((c) => c.listener.id);
    expect(layouts).toHaveLength(wrapped ? 4 : 3);
    if (wrapped) root.dispatchEvent(layouts.shift(), { x: 0, y: 0, width: 800, height: 41 });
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

// Chromium 159.0.8154.6: rows of 200, 100 and 300 px in a content container of 200 px, which they stick out of.
test.each([
  ['ltr', [0, 200, 300], [0, 200, 300]],
  ['rtl', [0, -100, -400], [0, -200, -300]],
])('scrollToLocation goes to a row outside a narrow content container, %s', (direction, lefts, wants) => {
  const { root, commands, scrollTo } = mount(direction);
  const ref = createRef<SectionListHandle>();
  const sections = [{ data: [1, 2, 3] }];
  const contentContainerStyle = { width: 200 };
  root.render(
    () => h(SectionList, { ref, horizontal: true, sections, renderItem: () => h('span'), contentContainerStyle }),
    {},
  );
  const layouts = commands.filter((c) => /layout/i.test(c.type) && c.listener).map((c) => c.listener.id);
  expect(layouts).toHaveLength(4);
  root.dispatchEvent(layouts.shift(), { x: 0, y: 0, width: 200, height: 40 });
  [200, 100, 300].forEach((width, i) => root.dispatchEvent(layouts[i], { x: lefts[i]!, y: 0, width, height: 40 }));
  const reached = [0, 1, 2].map((itemIndex) => {
    ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex, animated: false });
    return scrollTo.mock.lastCall![0].left + 0;
  });
  expect(reached).toEqual(wants);
});

// A bounce before the start is further from the end than the start is, not nearer.
test.each([
  ['a vertical list', false, 'ltr', { y: -30 }],
  ['a left-to-right row', true, 'ltr', { x: -30 }],
  ['a right-to-left row', true, 'rtl', { x: 30 }],
])('a bounce at the start of %s is not taken for a scroll to the end', (_, horizontal, direction, contentOffset) => {
  const { root, commands } = mount(direction);
  const onEndReached = vi.fn();
  // The padding makes the vertical list a plain scroll view.
  root.render(
    () =>
      h(SectionList, {
        horizontal,
        sections: [{ data: [1, 2, 3] }],
        renderItem: () => h('span'),
        contentContainerStyle: { alignItems: 'center' },
        onEndReached,
        onEndReachedThreshold: 0,
      }),
    {},
  );
  const scroll = commands.find((c) => c.type === 'scroll').listener.id;
  root.dispatchEvent(scroll, {
    nativeEvent: {
      contentOffset,
      contentSize: { width: 220, height: 220 },
      layoutMeasurement: { width: 200, height: 200 },
    },
  });
  expect(onEndReached).not.toHaveBeenCalled();
});

// On the web a row can tell its box before the container does, and a row further on can scroll in between.
test.each(['ltr', 'rtl'])('scrollToLocation works before the content container told its width, %s', (direction) => {
  const { root, commands, scrollTo } = mount(direction);
  const ref = createRef<SectionListHandle>();
  const sections = [{ data: [1, 2, 3] }];
  const contentContainerStyle = { paddingTop: 1 };
  root.render(
    () => h(SectionList, { ref, horizontal: true, sections, renderItem: () => h('span'), contentContainerStyle }),
    {},
  );
  const layouts = commands.filter((c) => /layout/i.test(c.type) && c.listener).map((c) => c.listener.id);
  const lefts = direction === 'rtl' ? [400, 300, 0] : [0, 200, 300];
  [200, 100, 300].forEach((width, i) => root.dispatchEvent(layouts[i + 1], { x: lefts[i], y: 0, width, height: 40 }));
  ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex: 2, animated: false });
  expect(scrollTo.mock.lastCall![0].left).toBe(direction === 'rtl' ? -300 : 300);
});
