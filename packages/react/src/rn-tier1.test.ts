import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { createElement as h, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Appearance, SectionList, StatusBar, useColorScheme, type SectionListHandle } from './index.js';
import { createHeightIndex } from '@bake-native/core/host';
import { distanceFromEnd, flattenSections, horizontalWindow, rowInsets } from './rn-list-rows.js';
import { reactRenderer } from './native-reconciler.js';
import '../../core/src/bake-prelude.js';
import { throwIfRead } from '../../core/src/first-screen.js';

afterEach(() => vi.unstubAllGlobals());

function mount(metrics = {}) {
  const commands: any[] = [];
  const scrollTo = vi.fn();
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name: string) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => ({ id, scrollTo, scrollHeight: 500, scrollWidth: 800, ...metrics }),
    prepareBatch: (_, batch) => ({ apply: () => commands.push(...batch.commands) }),
  });
  onTestFinished(() => root.dispose());
  return { root, commands, scrollTo };
}

const sections = [
  { key: 'one', data: ['one', 'header'] },
  { key: 'two', data: ['one'] },
];
const renderers = {
  renderSectionHeader: ({ section }) => h('span', null, 'start-' + section.key),
  renderSectionFooter: ({ section }) => h('span', null, 'end-' + section.key),
  keyExtractor: (item: string) => item,
  renderItem: ({ item, index, section }) => h('span', null, section.key + '-' + index + '-' + item),
};

test('section rows preserve item indices and section identity, with stable namespaced keys across reordering', () => {
  const rows = flattenSections(sections, renderers);
  expect(rows.map((r) => r.type)).toEqual(['header', 'item', 'item', 'footer', 'header', 'item', 'footer']);
  expect(rows[2]).toMatchObject({ item: 'header', index: 1, sectionIndex: 0, section: sections[0] });
  expect(rows[5].section).toBe(sections[1]);
  expect(rows[5].index).toBe(0);
  const keys = rows.map((r) => r.key);
  expect(new Set(keys).size).toBe(7);
  expect(flattenSections([...sections].reverse(), renderers).map((r) => r.key)).toEqual([
    ...keys.slice(4),
    ...keys.slice(0, 4),
  ]);
  expect(flattenSections([{ data: [] }], {})).toEqual([]);
  expect(distanceFromEnd({ scrollOffset: 12, contentHeight: 100, viewportHeight: 40 }, true)).toBe(12);
});

test('row padding and gaps apply once in visual order, with a flow fallback for container layout', () => {
  const insets = rowInsets({ padding: 10, paddingTop: 20, paddingHorizontal: 6, gap: 4 });
  expect(insets(0, 3, true)).toEqual({ paddingTop: 0, paddingBottom: 10, paddingLeft: 6, paddingRight: 6 });
  expect(insets(1, 3, true).paddingBottom).toBe(4);
  expect(insets(2, 3, true).paddingTop).toBe(20);
  expect(insets(0, 1, false)).toMatchObject({ paddingTop: 20, paddingBottom: 10 });
  expect(rowInsets({ justifyContent: 'center' })).toBeNull();
});

test('the insets of the rows follow the order of the declarations', () => {
  expect(rowInsets({ paddingTop: 20, padding: 10 })(0, 1, false)).toMatchObject({ paddingTop: 10, paddingBottom: 10 });
  expect(rowInsets({ paddingLeft: 1, paddingHorizontal: 6 })(0, 1, false)).toMatchObject({ paddingLeft: 6 });
  expect(rowInsets({ rowGap: 9, gap: 4 })(0, 2, false)).toMatchObject({ paddingBottom: 4 });
});

test('SectionList renders only visible slots and honors headers, empty content, footers and separating elements', () => {
  const { root, commands } = mount();
  const renderItem = vi.fn(({ item }) => h('span', null, item));
  const props = {
    sections: [{ data: Array.from({ length: 1000 }, (_, i) => i) }],
    ListHeaderComponent: () => h('span', null, 'header'),
    ListFooterComponent: h('span', null, 'footer'),
    ListEmptyComponent: () => h('span', null, 'empty'),
    ItemSeparatorComponent: () => h('span', null, 'between'),
    renderItem,
    inverted: true,
    contentContainerStyle: { padding: 8, gap: 2 },
    estimatedItemSize: 42,
  };
  root.render(() => h(SectionList, props), {});
  const node = commands.find((c) => c.type === 'bake-list');
  expect(node.props).toMatchObject({ listItemCount: 1002, listItemHeight: 42, listFlags: 9 });
  expect(renderItem).toHaveBeenCalledTimes(23);
  expect(renderItem).toHaveBeenCalledWith({ item: 0, index: 0, section: props.sections[0] });
  const html = (data: number[]) =>
    renderToStaticMarkup(h(SectionList, { ...props, horizontal: true, inverted: false, sections: [{ data }] }));
  expect(html([])).toMatch(/header.*empty.*footer/);
  expect(html([1, 2])).toMatch(/header.*1.*between.*2.*footer/);
  expect(html([1, 2]).match(/between/g)).toHaveLength(1);
});

test('SectionList reports threshold crossings only once per visit', () => {
  const { root, commands } = mount();
  const onEndReached = vi.fn();
  root.render(
    () =>
      h(SectionList, {
        sections,
        renderItem: () => null,
        onEndReached,
        onEndReachedThreshold: 0.25,
      }),
    {},
  );
  const scroll = commands.find((c) => c.type === 'scroll').listener.id;
  for (const y of [350, 380, 390, 320, 400]) {
    root.dispatchEvent(scroll, {
      nativeEvent: { contentOffset: { y }, contentSize: { height: 500 }, layoutMeasurement: { height: 100 } },
    });
  }
  expect(onEndReached.mock.calls).toEqual([[{ distanceFromEnd: 20 }], [{ distanceFromEnd: 0 }]]);
});

test('SectionList reports the end once when the rows near it turn out higher than their estimate', () => {
  const { root, commands } = mount();
  const onEndReached = vi.fn();
  root.render(() => h(SectionList, { sections, renderItem: () => null, onEndReached }), {});
  const scroll = commands.find((c) => c.type === 'scroll').listener.id;
  // A far scroll jumps to two viewports before the end, which is the threshold, and goes on from there.
  for (const [y, height] of [
    [0, 1000],
    [700, 1000],
    [720, 1090],
    [900, 1130],
    [1030, 1130],
  ]) {
    root.dispatchEvent(scroll, {
      nativeEvent: { contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: 100 } },
    });
  }
  expect(onEndReached).toHaveBeenCalledTimes(1);
});

test('SectionList reports the end once when rows above the reader turn out lower than their estimate', () => {
  const { root, commands } = mount();
  const onEndReached = vi.fn();
  root.render(() => h(SectionList, { sections, renderItem: () => null, onEndReached }), {});
  const scroll = commands.find((c) => c.type === 'scroll').listener.id;
  // The list keeps its place, so the reader stays 190 before the end while the content gets 90 lower.
  for (const [y, height] of [
    [710, 1000],
    [620, 910],
    [621, 910],
  ]) {
    root.dispatchEvent(scroll, {
      nativeEvent: { contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: 100 } },
    });
  }
  expect(onEndReached.mock.calls).toEqual([[{ distanceFromEnd: 190 }]]);
});

test('SectionList re-arms the end callback on count changes, not new render functions', () => {
  const { root, commands } = mount();
  const onEndReached = vi.fn();
  function Screen({ sections }) {
    return h(SectionList, { sections, renderItem: ({ item }) => h('span', null, String(item)), onEndReached });
  }
  const end = () => {
    const scroll = commands.filter((c) => c.type === 'scroll' && c.listener).at(-1).listener.id;
    root.dispatchEvent(scroll, {
      nativeEvent: { contentOffset: { y: 400 }, contentSize: { height: 500 }, layoutMeasurement: { height: 100 } },
    });
  };
  root.render(Screen, { sections });
  end();
  root.render(Screen, { sections });
  end();
  expect(onEndReached).toHaveBeenCalledTimes(1);
  root.render(Screen, { sections: [...sections, { key: 'three', data: ['two'] }] });
  end();
  expect(onEndReached).toHaveBeenCalledTimes(2);
});

test('horizontal spacers preserve measured widths, gaps and inverted windows', () => {
  const widths = createHeightIndex(100, 50);
  widths.setMeasured(0, 100);
  const expected = { start: 7, end: 14, before: 395, after: 4295 };
  expect(horizontalWindow(widths, 500, 100, false, 5)).toEqual(expected);
  expect(horizontalWindow(widths, 4445, 100, true, 5)).toEqual(expected);
  expect(horizontalWindow(widths, 4900, 0, false, 5).end).toBe(100);
});

test('horizontal SectionList windows items along x and reports distance from the right edge', () => {
  const { root, commands } = mount();
  const renderItem = vi.fn(({ item }) => h('span', null, item));
  const props = {
    horizontal: true,
    sections: [{ data: Array.from({ length: 1000 }, (_, i) => i) }],
    renderItem,
    estimatedItemSize: 50,
    onEndReached: vi.fn(),
  };
  root.render(() => h(SectionList, props), {});
  expect(renderItem.mock.calls.length).toBeLessThan(50);
  expect(renderItem).toHaveBeenCalledWith({ item: 0, index: 0, section: props.sections[0] });
  renderItem.mockClear();
  const scroll = commands.find((c) => c.type === 'scroll').listener.id;
  root.dispatchEvent(scroll, {
    nativeEvent: { contentOffset: { x: 49800 }, contentSize: { width: 50000 }, layoutMeasurement: { width: 200 } },
  });
  expect(renderItem).toHaveBeenCalledWith({ item: 999, index: 999, section: props.sections[0] });
  expect(renderItem.mock.calls.length).toBeLessThan(50);
  expect(props.onEndReached).toHaveBeenCalledWith({ distanceFromEnd: 0 });
});

test('SectionList scrollToLocation accounts for list and section decorations', () => {
  const { root, commands, scrollTo } = mount();
  const ref = createRef<SectionListHandle>();
  root.render(() => h(SectionList, { ref, sections, ...renderers, ListHeaderComponent: h('span', null, 'all') }), {});
  root.runInput(() => ref.current!.scrollToLocation({ sectionIndex: 1, itemIndex: 0, animated: true }));
  expect(commands.some((c) => c.props?.['data-bake-scroll-index'] === '1:6:1:0')).toBe(true);
  ref.current!.scrollToOffset({ offset: 12 });
  expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 12, behavior: 'auto' });
});

test('SectionList uses estimated offsets for vertical flow and ignores missing locations', () => {
  const { root, scrollTo } = mount();
  const ref = createRef<SectionListHandle>();
  root.render(
    () =>
      h(SectionList, {
        ref,
        sections,
        ...renderers,
        contentContainerStyle: { justifyContent: 'center' },
        estimatedItemSize: 40,
      }),
    {},
  );
  ref.current!.scrollToLocation({ sectionIndex: 1, itemIndex: 1 });
  expect(scrollTo).not.toHaveBeenCalled();
  ref.current!.scrollToLocation({ sectionIndex: 1, itemIndex: 0, animated: true });
  expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 200, behavior: 'smooth' });
});

test('horizontal SectionList uses measured widths for later rows and measured positions for visible rows', () => {
  const { root, commands, scrollTo } = mount({ clientWidth: 120 });
  const ref = createRef<SectionListHandle>();
  root.render(() => h(SectionList, { ref, sections, horizontal: true, renderItem: renderers.renderItem }), {});
  const layout = commands.find((c) => c.type === 'parentlayout').listener.id;
  root.dispatchEvent(layout, { type: 'layout', x: 8, y: 0, width: 75, height: 40 });
  ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex: 0 });
  ref.current!.scrollToLocation({ sectionIndex: 1, itemIndex: 0 });
  expect(scrollTo.mock.calls.map(([options]) => options.left)).toEqual([8, 125]);
  const scroll = commands.find((c) => c.type === 'scroll' && c.listener).listener.id;
  root.dispatchEvent(scroll, { currentTarget: {} });
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

test('the gap of a horizontal SectionList follows the order of the declarations', () => {
  const offsetOfRowTen = (contentContainerStyle) => {
    const { root, scrollTo } = mount();
    const ref = createRef<SectionListHandle>();
    const props = {
      ref,
      horizontal: true,
      estimatedItemSize: 50,
      contentContainerStyle,
      renderItem: renderers.renderItem,
    };
    root.render(() => h(SectionList, { ...props, sections: [{ data: Array.from({ length: 100 }, (_, i) => i) }] }), {});
    ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex: 10 });
    return scrollTo.mock.calls[0][0].left;
  };
  expect(offsetOfRowTen({ columnGap: 9, gap: 4 })).toBe(540);
  expect(offsetOfRowTen([{ columnGap: 9 }, { gap: 4 }])).toBe(540);
  expect(offsetOfRowTen({ gap: 4, columnGap: 9 })).toBe(590);
  expect(offsetOfRowTen({ gap: 4 })).toBe(540);
  expect(offsetOfRowTen(undefined)).toBe(500);
});

test('inverted vertical SectionList uses scrollport metrics and counts offsets from the last row', () => {
  const { root, commands, scrollTo } = mount();
  const ref = createRef<SectionListHandle>();
  const onEndReached = vi.fn();
  root.render(
    () =>
      h(SectionList, {
        ref,
        sections,
        inverted: true,
        renderItem: renderers.renderItem,
        onEndReached,
        contentContainerStyle: { justifyContent: 'center' },
      }),
    {},
  );
  ref.current!.scrollToLocation({ sectionIndex: 0, itemIndex: 0, animated: false });
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 100, behavior: 'auto' });
  const scroll = commands.find((c) => c.type === 'scroll').listener.id;
  root.dispatchEvent(scroll, { currentTarget: { scrollTop: 25, scrollHeight: 500, clientHeight: 100 } });
  expect(onEndReached).toHaveBeenCalledWith({ distanceFromEnd: 25 });
});

test('SectionList displays empty content without a header or footer', () => {
  const empty = h('span', null, 'no sections');
  const html = renderToStaticMarkup(
    h(SectionList, { sections: [], horizontal: true, renderItem: renderers.renderItem, ListEmptyComponent: empty }),
  );
  expect(html).toContain('no sections');
});

test('horizontal SectionList uses row flow, inverted order, container style and both separator kinds', () => {
  const { root, scrollTo } = mount();
  const ref = createRef<SectionListHandle>();
  const props = {
    ref,
    sections,
    ...renderers,
    horizontal: true,
    inverted: true,
    contentContainerStyle: { padding: 12 },
    estimatedItemSize: 80,
    ItemSeparatorComponent: () => h('span', null, 'between'),
    SectionSeparatorComponent: () => h('span', null, 'edge'),
  };
  const html = renderToStaticMarkup(h(SectionList, props));
  expect(html).toMatch(/flex-direction:row/);
  expect(html).toContain('padding:12px');
  expect(html).toMatch(/end-two.*two-0-one.*start-two.*end-one.*one-1-header.*one-0-one.*start-one/);
  expect(html.match(/between/g)).toHaveLength(1);
  expect(html.match(/edge/g)).toHaveLength(4);
  root.render(() => h(SectionList, props), {});
  ref.current!.scrollToLocation({ sectionIndex: 1, itemIndex: 0, animated: false });
  expect(scrollTo).toHaveBeenCalledWith({ left: 80, top: 0, behavior: 'auto' });
});

/** `matchMedia` as a browser and the native targets have it, for the color scheme alone. */
function stubScheme(dark: boolean) {
  const changes = new Set<() => void>();
  const query = {
    get matches() {
      return dark;
    },
    addEventListener: vi.fn((_: string, fn: () => void) => changes.add(fn)),
    removeEventListener: vi.fn((_: string, fn: () => void) => changes.delete(fn)),
  };
  const matchMedia = vi.fn((_: string) => query);
  vi.stubGlobal('matchMedia', matchMedia);
  return {
    query,
    matchMedia,
    change(next: boolean) {
      dark = next;
      for (const fn of [...changes]) fn();
    },
  };
}

test('useColorScheme has the scheme of the system in the first render, and follows it', () => {
  const { root } = mount();
  const system = stubScheme(true);
  const themes: string[] = [];
  function Theme() {
    themes.push(useColorScheme());
    return null;
  }
  root.render(Theme, {});
  expect(themes).toEqual(['dark']);
  expect(system.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
  root.runInput(() => system.change(false));
  expect(themes).toEqual(['dark', 'light']);
});

test('useColorScheme is light where nothing answers media queries', () => {
  const { root } = mount();
  vi.stubGlobal('matchMedia', undefined);
  const themes: string[] = [];
  root.render(() => {
    themes.push(useColorScheme());
    return null;
  }, {});
  expect(themes).toEqual(['light']);
});

test('a page rendered on a server is light', () => {
  stubScheme(true);
  const Theme = () => h('span', null, useColorScheme());
  expect(renderToStaticMarkup(h(Theme))).toBe('<span>light</span>');
});

test('Appearance shares a media query listener with the hook and restores system changes after overrides', () => {
  const { root } = mount();
  const system = stubScheme(false);
  const listener = vi.fn();
  const sub = Appearance.addChangeListener(listener);
  const themes: string[] = [];
  function Theme() {
    themes.push(useColorScheme());
    return null;
  }
  root.render(Theme, {});
  expect(system.query.addEventListener).toHaveBeenCalledTimes(1);
  root.runInput(() => system.change(true));
  root.runInput(() => Appearance.setColorScheme('light'));
  // The override hides what the system does meanwhile.
  root.runInput(() => system.change(false));
  root.runInput(() => system.change(true));
  root.runInput(() => Appearance.setColorScheme(null));
  expect(themes).toEqual(['light', 'dark', 'light', 'dark']);
  expect(listener.mock.calls).toEqual([
    [{ colorScheme: 'dark' }],
    [{ colorScheme: 'light' }],
    [{ colorScheme: 'dark' }],
  ]);
  sub.remove();
  sub.remove();
  expect(system.query.removeEventListener).not.toHaveBeenCalled();
  root.render(() => null, {});
  expect(system.query.removeEventListener).toHaveBeenCalledTimes(1);
});

test('StatusBar merges by property, replaces in place and restores the previous entry on unmount', () => {
  const { root } = mount();
  const bridge = { setBarStyle: vi.fn(), setHidden: vi.fn(), setBackgroundColor: vi.fn(), setTranslucent: vi.fn() };
  vi.stubGlobal('__bnModules', { StatusBar: bridge });
  StatusBar.setBarStyle('default');
  StatusBar.setHidden(false);
  StatusBar.setBackgroundColor('transparent');
  const base = StatusBar.pushStackEntry({ barStyle: 'dark-content', backgroundColor: 'red' });
  root.render(() => h(StatusBar, { hidden: true, translucent: true, barStyle: 'light-content', animated: true }), {});
  expect(bridge.setHidden).toHaveBeenLastCalledWith(true, 'fade');
  expect(bridge.setTranslucent).toHaveBeenCalledWith(true);
  const next = StatusBar.replaceStackEntry(base, { barStyle: 'dark-content', backgroundColor: 'blue' });
  expect(bridge.setBackgroundColor).toHaveBeenLastCalledWith('blue', false);
  expect(bridge.setBarStyle).toHaveBeenLastCalledWith('light-content', true);
  root.render(() => null, {});
  expect(bridge.setBarStyle).toHaveBeenLastCalledWith('dark-content', false);
  expect(bridge.setHidden).toHaveBeenLastCalledWith(false, 'none');
  StatusBar.popStackEntry(next);
  expect(bridge.setBackgroundColor).toHaveBeenLastCalledWith('transparent', false);
});

test('StatusBar renders nothing and works with no installed bridge', () => {
  expect(renderToStaticMarkup(h(StatusBar, { hidden: true }))).toBe('');
  StatusBar.popStackEntry(StatusBar.pushStackEntry({ hidden: true }));
});
