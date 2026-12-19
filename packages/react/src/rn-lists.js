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
import { createHeightIndex } from '@bake-native/core/host';
import { List } from './list.js';
import { ScrollView } from './components.js';
import { View } from './primitives.js';
import { chunkRows, distanceFromEnd, flattenSections, horizontalWindow, itemKey, rowInsets } from './rn-list-rows.js';
import { StyleSheet } from './style.js';

export { flattenSections };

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

const empty = [];

export const FlatList = /* @__PURE__ */ forwardRef(function FlatList(props, ref) {
  const { data, numColumns = 1, horizontal } = props;
  if (horizontal && numColumns > 1) throw new Error('FlatList numColumns requires vertical scrolling');
  const rows = useMemo(() => chunkRows(data ?? empty, numColumns), [data, numColumns]);
  return h(Rows, { props, data: rows, ref });
});

export const SectionList = /* @__PURE__ */ forwardRef(function SectionList(props, ref) {
  const { sections, renderSectionHeader, renderSectionFooter, renderItem, keyExtractor } = props;
  const data = useMemo(
    () => flattenSections(sections, { renderSectionHeader, renderSectionFooter, renderItem, keyExtractor }),
    [sections, renderSectionHeader, renderSectionFooter, renderItem, keyExtractor],
  );
  return h(Rows, { props, data, sectioned: true, ref });
});

const Rows = /* @__PURE__ */ forwardRef(function Rows({ props, data, sectioned }, ref) {
  const {
    style,
    horizontal,
    inverted,
    contentContainerStyle,
    estimatedItemSize = 50,
    getItemLayout,
    keyExtractor = itemKey,
    renderItem,
    numColumns = 1,
    columnWrapperStyle,
    ItemSeparatorComponent,
    ListHeaderComponent: Header,
    ListFooterComponent: Footer,
    ListEmptyComponent: Empty,
    onEndReached,
    onEndReachedThreshold = 2,
  } = props;
  const header = Header ? 1 : 0;
  const list = useRef(null);
  const sent = useRef(null);
  const itemCount = sectioned ? data.length : (props.data?.length ?? 0);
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
    if (numColumns > 1)
      return 'row:' + JSON.stringify(item.map((cell, column) => keyExtractor(cell, index * numColumns + column)));
    return 'row:' + (sectioned ? item.key : keyExtractor(item, index));
  }
  function render({ item, index: position }) {
    const index = position - header;
    if (index < 0) return component(Header);
    if (index >= data.length) return component(Footer && position === rows.length - 1 ? Footer : Empty);
    if (sectioned) return renderSectionRow(item, props);
    const content =
      numColumns === 1
        ? renderItem({ item, index })
        : h(
            View,
            { style: [{ flexDirection: 'row' }, columnWrapperStyle] },
            item.map((cell, column) => {
              const cellIndex = index * numColumns + column;
              return h(Fragment, { key: keyExtractor(cell, cellIndex) }, renderItem({ item: cell, index: cellIndex }));
            }),
          );
    if (!ItemSeparatorComponent || index + 1 === data.length) return content;
    const leadingItem = numColumns === 1 ? item : item[item.length - 1];
    return separated(content, null, component(ItemSeparatorComponent, { leadingItem }), inverted);
  }

  function scroll(event) {
    if (!onEndReached) return;
    const distance = distanceFromEnd(event, inverted);
    if (distance > event.viewportHeight * onEndReachedThreshold) sent.current = null;
    else if (sent.current !== itemCount) {
      sent.current = itemCount;
      onEndReached({ distanceFromEnd: distance });
    }
  }

  // List's host slots only support the vertical axis. Window horizontal rows
  // in a real horizontal scrollport using the same prefix-sum index as List.
  const container = StyleSheet.flatten(contentContainerStyle);
  const insets = rowInsets(container);
  const flow = horizontal || insets === null;
  const axis = horizontal ? 'x' : 'y';
  const size = horizontal ? 'width' : 'height';
  const gap = Number(container?.columnGap ?? container?.gap) || 0;
  const estimate = getItemLayout && data.length ? getItemLayout(props.data, 0).length : estimatedItemSize;
  const widths = useMemo(
    () => (horizontal ? createHeightIndex(rows.length, estimate + gap) : null),
    [horizontal, rows, estimate, gap],
  );
  const viewport = useRef({ offset: 0, width: 0 });
  const [, refresh] = useReducer((n) => n + 1, 0);
  const range = widths && horizontalWindow(widths, viewport.current.offset, viewport.current.width, inverted, gap);
  useLayoutEffect(() => {
    if (flow && inverted) list.current?.scrollToEnd({ animated: false });
    if (horizontal) {
      const node = list.current?.getScrollableNode();
      viewport.current = { offset: node?.scrollLeft ?? 0, width: node?.clientWidth ?? 0 };
      if (viewport.current.width) refresh();
    }
  }, [flow, inverted, horizontal]);
  useImperativeHandle(ref, () => {
    function scrollToOffset({ offset, animated }) {
      if (flow) list.current?.scrollTo({ [axis]: offset, animated });
      else list.current?.scrollToOffset({ offset, animated });
    }
    function scrollToIndex({ index, animated }) {
      if (index < 0 || index >= itemCount) return;
      const position = Math.floor(index / numColumns) + header;
      if (flow) {
        const measured = measurements.get(key(rows[position], position));
        const estimatedOffset = widths
          ? inverted
            ? widths.totalHeight() - widths.prefixSum(position + 1)
            : widths.prefixSum(position)
          : (inverted ? rows.length - position - 1 : position) * estimatedItemSize;
        const exact = !inverted && !header && getItemLayout?.(props.data, index);
        scrollToOffset({ offset: measured ?? (exact ? exact.offset : estimatedOffset), animated });
      } else if (getItemLayout && !header && !inverted && !insets) {
        scrollToOffset({ offset: getItemLayout(props.data, index).offset, animated });
      } else list.current?.scrollToIndex({ index: position, animated });
    }
    if (sectioned)
      return {
        scrollToOffset,
        scrollToLocation({ sectionIndex, itemIndex, animated }) {
          const index = data.findIndex(
            (row) => row.type === 'item' && row.sectionIndex === sectionIndex && row.index === itemIndex,
          );
          scrollToIndex({ index, animated });
        },
      };
    return {
      scrollToOffset,
      scrollToIndex,
      scrollToEnd(options) {
        if (inverted) scrollToOffset({ offset: 0, animated: options?.animated });
        else list.current?.scrollToEnd(options);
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
      estimatedItemHeight: estimate,
      onScroll: onEndReached ? scroll : undefined,
      inverted,
    });

  function handleScroll(event) {
    const ne = event.nativeEvent;
    const node = event.currentTarget ?? list.current?.getScrollableNode();
    const metrics = {
      scrollOffset: ne?.contentOffset?.[axis] ?? node?.[horizontal ? 'scrollLeft' : 'scrollTop'] ?? 0,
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
            measurements.set(id, layout[axis]);
            if (widths && layout.width > 0 && widths.setMeasured(index, layout.width + gap)) refresh();
          },
        },
        render({ item, index }),
      ),
    );
  }
  if (range?.after) children.push(h(View, { key: 'after', style: { width: range.after } }));
  return h(
    ScrollView,
    {
      ref: list,
      horizontal,
      style,
      contentContainerStyle,
      onScroll: horizontal || onEndReached ? handleScroll : undefined,
    },
    inverted ? children.reverse() : children,
  );
});
