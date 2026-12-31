import {
  createElement as h,
  Fragment,
  forwardRef,
  isValidElement,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import { createHeightIndex, inSourceOrder, scrollLeftAt } from '@bake-native/core/host';
import { List } from './list.js';
import { ScrollView } from './components.js';
import { View } from './primitives.js';
import { distanceFromEnd, flattenSections, horizontalWindow, rowInsets } from './rn-list-rows.js';
import { StyleSheet } from './style.js';

function component(Component, props) {
  if (!Component) return null;
  return isValidElement(Component) ? Component : h(Component, props);
}

function separated(content, before, after, inverted) {
  if (!before && !after) return content;
  return h(Fragment, null, inverted ? after : before, content, inverted ? before : after);
}

function renderSectionRow(row, props) {
  const { section, index, item, render } = row;
  if (row.type !== 'item') return render({ section });
  const separator = section.ItemSeparatorComponent ?? props.ItemSeparatorComponent;
  const edge = props.SectionSeparatorComponent;
  return separated(
    render({ item, index, section }),
    index === 0 && component(edge, { trailingItem: item, section }),
    component(index + 1 < section.data.length ? separator : edge, { leadingItem: item, section }),
    props.inverted,
  );
}

export const SectionList = /* @__PURE__ */ forwardRef(function SectionList(props, ref) {
  const { sections, renderSectionHeader, renderSectionFooter, renderItem, keyExtractor } = props;
  const data = useMemo(
    () => flattenSections(sections, { renderSectionHeader, renderSectionFooter, renderItem, keyExtractor }),
    [sections, renderSectionHeader, renderSectionFooter, renderItem, keyExtractor],
  );
  const {
    style,
    horizontal,
    inverted,
    contentContainerStyle,
    estimatedItemSize = 50,
    ListHeaderComponent: Header,
    ListFooterComponent: Footer,
    ListEmptyComponent: Empty,
    onEndReached,
    onEndReachedThreshold = 2,
  } = props;
  const header = Header ? 1 : 0;
  const list = useRef(null);
  const sent = useRef(null);
  const itemCount = data.length;
  useLayoutEffect(() => {
    sent.current = null;
  }, [itemCount]);
  const measurements = useMemo(() => new Map(), [horizontal, data]);
  const rows = useMemo(() => {
    if (!Header && !Footer && (data.length || !Empty)) return data;
    const result = data.slice();
    if (!result.length && Empty) result.push(null);
    if (Header) result.unshift(null);
    if (Footer) result.push(null);
    return result;
  }, [Header, Footer, Empty, data]);

  function key(item, position) {
    const index = position - header;
    if (index < 0) return 'header';
    if (index >= data.length) return Footer && position === rows.length - 1 ? 'footer' : 'empty';
    return 'row:' + item.key;
  }
  function render({ item, index: position }) {
    const index = position - header;
    if (index < 0) return component(Header);
    if (index >= data.length) return component(Footer && position === rows.length - 1 ? Footer : Empty);
    return renderSectionRow(item, props);
  }

  function scroll(event) {
    if (!onEndReached) return;
    const distance = distanceFromEnd(event, inverted);
    const threshold = event.viewportHeight * onEndReachedThreshold;
    // The end can move away from the reader too: rows get their own heights when they come into view.
    if (sent.current !== null) {
      const grown = Math.max(0, event.contentHeight - sent.current);
      if (distance - grown > threshold) sent.current = null;
    } else if (distance <= threshold) {
      sent.current = event.contentHeight;
      onEndReached({ distanceFromEnd: distance });
    }
  }

  // List's host slots only support the vertical axis. Window horizontal rows
  // in a real horizontal scrollport using the same prefix-sum index as List.
  const container = inSourceOrder(StyleSheet.flatten(contentContainerStyle) ?? {});
  const insets = rowInsets(container);
  const flow = horizontal || insets === null;
  const axis = horizontal ? 'x' : 'y';
  const size = horizontal ? 'width' : 'height';
  const gap = Number(container.columnGap ?? container.gap) || 0;
  const widths = useMemo(
    () => (horizontal ? createHeightIndex(rows.length, estimatedItemSize + gap) : null),
    [horizontal, rows, estimatedItemSize, gap],
  );
  const viewport = useRef({ offset: 0, width: 0 });
  // Whether `scrollLeft` went from 0 down when the core was last asked. Asked again only while it does, or below 0.
  const backwards = useRef(false);
  function wayFromStart(node, scrollLeft) {
    if (!scrollLeft || !(scrollLeft < 0 || backwards.current)) return scrollLeft;
    const way = scrollLeftAt(node, scrollLeft);
    backwards.current = way !== scrollLeft;
    return way;
  }
  // The width of the content container. Its rows can stick out of it.
  const inner = useRef(0);
  const [, refresh] = useReducer((n) => n + 1, 0);
  const range = widths && horizontalWindow(widths, viewport.current.offset, viewport.current.width, inverted, gap);
  useLayoutEffect(() => {
    if (flow && inverted) list.current?.scrollToEnd({ animated: false });
    if (horizontal) {
      const node = list.current?.getScrollableNode();
      backwards.current = !!node && scrollLeftAt(node, 1) < 0;
      viewport.current = { offset: wayFromStart(node, node?.scrollLeft ?? 0), width: node?.clientWidth ?? 0 };
      if (viewport.current.width) refresh();
    }
  }, [flow, inverted, horizontal]);
  useImperativeHandle(ref, () => {
    function scrollToOffset({ offset, animated }) {
      const node = horizontal && list.current?.getScrollableNode();
      if (flow) list.current?.scrollTo({ [axis]: node ? scrollLeftAt(node, offset) : offset, animated });
      else list.current?.scrollToOffset({ offset, animated });
    }
    // The way from the start of the content to a row with this layout. Its box is the scroll box or the container, and
    // undefined until that has told its width: on the web a row can be first.
    function offsetOf(layout) {
      const node = horizontal && list.current?.getScrollableNode();
      if (!node || scrollLeftAt(node, 1) > 0) return layout[axis];
      const width = contentContainerStyle ? inner.current : node.clientWidth;
      return width ? width - layout.x - layout.width : undefined;
    }
    return {
      scrollToOffset,
      scrollToLocation({ sectionIndex, itemIndex, animated }) {
        const index = data.findIndex(
          (row) => row.type === 'item' && row.sectionIndex === sectionIndex && row.index === itemIndex,
        );
        if (index < 0) return;
        const position = index + header;
        if (!flow) {
          list.current?.scrollToIndex({ index: position, animated });
          return;
        }
        const measured = measurements.get(key(rows[position], position));
        const estimatedOffset = widths
          ? inverted
            ? widths.totalHeight() - widths.prefixSum(position + 1)
            : widths.prefixSum(position)
          : (inverted ? rows.length - position - 1 : position) * estimatedItemSize;
        scrollToOffset({ offset: (measured && offsetOf(measured)) ?? estimatedOffset, animated });
      },
    };
  });

  if (!flow)
    return h(List, {
      ref: list,
      data: rows,
      renderItem: insets
        ? (info) => h(View, { style: insets(info.index, rows.length, inverted) }, render(info))
        : render,
      keyExtractor: key,
      style: style || { flex: 1 },
      estimatedItemHeight: estimatedItemSize,
      onScroll: onEndReached ? scroll : undefined,
      inverted,
    });

  function handleScroll(event) {
    const ne = event.nativeEvent;
    const node = event.currentTarget ?? list.current?.getScrollableNode();
    const offset = ne?.contentOffset?.[axis] ?? node?.[horizontal ? 'scrollLeft' : 'scrollTop'] ?? 0;
    const metrics = {
      // The way from the start, also in a right-to-left list. Below 0 in a bounce before it.
      scrollOffset: horizontal ? wayFromStart(node, offset) : offset,
      contentHeight: ne?.contentSize?.[size] || node?.[horizontal ? 'scrollWidth' : 'scrollHeight'] || 0,
      viewportHeight: ne?.layoutMeasurement?.[size] || node?.[horizontal ? 'clientWidth' : 'clientHeight'] || 0,
    };
    if (widths) {
      const { scrollOffset: offset, viewportHeight: width } = metrics;
      viewport.current = { offset, width };
      const next = horizontalWindow(widths, offset, width, inverted, gap);
      if (next.start !== range.start || next.end !== range.end) refresh();
    }
    scroll(metrics);
  }
  const children = [];
  if (range?.before) children.push(h(View, { key: 'before', style: { width: range.before } }));
  for (let index = range?.start ?? 0; index < (range?.end ?? rows.length); index++) {
    const item = rows[index];
    const id = key(item, index);
    children.push(
      h(
        View,
        {
          key: id,
          style: horizontal ? { flexDirection: 'row' } : undefined,
          onLayout: (e) => {
            const layout = e.nativeEvent.layout;
            measurements.set(id, layout);
            if (widths && layout.width > 0 && widths.setMeasured(index, layout.width + gap)) refresh();
          },
        },
        render({ item, index }),
      ),
    );
  }
  if (range?.after) children.push(h(View, { key: 'after', style: { width: range.after } }));
  if (inverted) children.reverse();
  // The element that `ScrollView` makes of a `contentContainerStyle`, made here for its width.
  const content = contentContainerStyle
    ? h(
        View,
        {
          style: [{ flexDirection: horizontal ? 'row' : 'column' }, contentContainerStyle],
          onLayout: horizontal ? (e) => void (inner.current = e.nativeEvent.layout.width) : undefined,
        },
        children,
      )
    : children;
  return h(
    ScrollView,
    { ref: list, horizontal, style, onScroll: horizontal || onEndReached ? handleScroll : undefined },
    content,
  );
});
