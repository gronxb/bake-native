import {
  createElement as h,
  Fragment,
  forwardRef,
  isValidElement,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { List } from './list.js';
import { ScrollView } from './components.js';
import { View } from './primitives.js';
import { distanceFromEnd, flattenSections, itemKey, rowInsets } from './rn-list-rows.js';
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
  return h(Rows, { props, data: props.data ?? empty, ref });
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
    return 'row:' + (sectioned ? item.key : keyExtractor(item, index));
  }
  function render({ item, index: position }) {
    const index = position - header;
    if (index < 0) return component(Header);
    if (index >= data.length) return component(Footer && position === rows.length - 1 ? Footer : Empty);
    if (sectioned) return renderSectionRow(item, props);
    const content = renderItem({ item, index });
    if (!ItemSeparatorComponent || index + 1 === data.length) return content;
    return separated(content, null, component(ItemSeparatorComponent, { leadingItem: item }), inverted);
  }

  function scroll(event) {
    if (!onEndReached) return;
    const distance = distanceFromEnd(event, inverted);
    if (distance > event.viewportHeight * onEndReachedThreshold) sent.current = null;
    else if (sent.current !== data) {
      sent.current = data;
      onEndReached({ distanceFromEnd: distance });
    }
  }

  // List owns a vertical scrollport with absolutely positioned slots. Horizontal
  // content and a separately styled flex container need ScrollView's flow layout.
  const insets = rowInsets(StyleSheet.flatten(contentContainerStyle));
  const flow = horizontal || insets === null;
  const axis = horizontal ? 'x' : 'y';
  const size = horizontal ? 'width' : 'height';
  useLayoutEffect(() => {
    if (flow && inverted) list.current?.scrollToEnd({ animated: false });
  }, [flow, inverted, horizontal]);
  useImperativeHandle(ref, () => {
    function scrollToOffset({ offset, animated }) {
      if (flow) list.current?.scrollTo({ [axis]: offset, animated });
      else list.current?.scrollToOffset({ offset, animated });
    }
    function scrollToIndex({ index, animated }) {
      if (index < 0 || index >= data.length) return;
      const position = index + header;
      if (flow) {
        const measured = measurements.get(key(rows[position], position));
        const estimate = (inverted ? rows.length - position - 1 : position) * estimatedItemSize;
        const exact = !inverted && !header && getItemLayout?.(data, index);
        scrollToOffset({ offset: measured ?? (exact ? exact.offset : estimate), animated });
      } else if (getItemLayout && !header && !inverted && !insets) {
        scrollToOffset({ offset: getItemLayout(data, index).offset, animated });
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
      estimatedItemHeight: getItemLayout && data.length ? getItemLayout(data, 0).length : estimatedItemSize,
      onScroll: onEndReached ? scroll : undefined,
      inverted,
    });

  function handleScroll(event) {
    const ne = event.nativeEvent;
    const node = event.currentTarget ?? list.current?.getScrollableNode();
    scroll({
      scrollOffset: ne?.contentOffset?.[axis] ?? node?.[horizontal ? 'scrollLeft' : 'scrollTop'] ?? 0,
      contentHeight: ne?.contentSize?.[size] ?? node?.[horizontal ? 'scrollWidth' : 'scrollHeight'] ?? 0,
      viewportHeight: ne?.layoutMeasurement?.[size] ?? node?.[horizontal ? 'clientWidth' : 'clientHeight'] ?? 0,
    });
  }
  const children = rows.map((item, index) => {
    const id = key(item, index);
    return h(
      View,
      {
        key: id,
        style: horizontal ? { flexDirection: 'row' } : undefined,
        onLayout: (e) => measurements.set(id, e.nativeEvent.layout[axis]),
      },
      render({ item, index }),
    );
  });
  return h(
    ScrollView,
    { ref: list, horizontal, style, contentContainerStyle, onScroll: onEndReached ? handleScroll : undefined },
    inverted ? children.reverse() : children,
  );
});
