// Shared fail-closed <List> prop contract and bitflag encoder used by both
// @bake-native/react and @bake-native/octane (and their build-time compiler checks).

import { LIST_ASKS_FOR_ITEMS } from './signal/schema.js';

export const LIST_FLAG_DYNAMIC_HEIGHT = 1 << 0;
export const LIST_FLAG_STICKY_BOTTOM = 1 << 1;
export const LIST_FLAG_ALIGN_END = 1 << 2;
export const LIST_FLAG_INVERTED = 1 << 3;
export const LIST_FLAG_MASONRY = 1 << 4;
export const LIST_COLUMNS_SHIFT = 5;
export const LIST_COLUMNS_MASK = 0x3f;
const LIST_FLAG_VISIBLE_ITEMS = 1 << 11;
export const LIST_MAX_COLUMNS = 64;

export const STICKY_BOTTOM_THRESHOLD = 24;

export const SHARED_LIST_PROPS = [
  'data',
  'itemHeight',
  'estimatedItemHeight',
  'renderItem',
  'keyExtractor',
  'recycleItems',
  'recycleViews',
  'initialCount',
  'overscan',
  'stickyToBottom',
  'alignToEnd',
  'inverted',
  'layout',
  'numColumns',
  'isFullWidth',
  'onScroll',
  'onVisibleItemsChange',
  'className',
  'style',
];

export const OCTANE_EXTRA_LIST_PROPS = ['class', 'poolSize', 'renderSlot', 'ref'];

export const requiredListProps = ['data', 'renderItem'];

export function isMasonryLayout(props) {
  return props?.layout === 'masonry';
}

export function resolveListColumns(props) {
  if (props?.numColumns !== undefined) {
    return Math.max(1, Math.min(LIST_MAX_COLUMNS, Math.floor(Number(props.numColumns))));
  }
  return isMasonryLayout(props) ? 2 : 1;
}

function parseGapPx(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === 'normal') return undefined;
    const match = /^([0-9]+(?:\.[0-9]+)?)(?:px)?$/.exec(trimmed);
    if (!match) return undefined;
    const parsed = Number(match[1]);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

function collectStyleGaps(style, out) {
  if (style == null || typeof style !== 'object') return;
  if (Array.isArray(style)) {
    for (const item of style) collectStyleGaps(item, out);
    return;
  }
  const gap = parseGapPx(style.gap);
  if (gap !== undefined) {
    out.columnGap = gap;
    out.rowGap = gap;
  }
  const columnGap = parseGapPx(style.columnGap);
  if (columnGap !== undefined) out.columnGap = columnGap;
  const rowGap = parseGapPx(style.rowGap);
  if (rowGap !== undefined) out.rowGap = rowGap;
}

export function resolveListGaps(style, computedStyle = null) {
  const out = { columnGap: undefined, rowGap: undefined };
  collectStyleGaps(style, out);
  if (computedStyle && typeof computedStyle === 'object') {
    if (out.columnGap === undefined) out.columnGap = parseGapPx(computedStyle.columnGap);
    if (out.rowGap === undefined) out.rowGap = parseGapPx(computedStyle.rowGap);
  }
  return {
    columnGap: out.columnGap ?? 0,
    rowGap: out.rowGap ?? 0,
  };
}

export function encodeFullWidthRows(data, isFullWidth) {
  if (typeof isFullWidth !== 'function') return undefined;
  if (!Array.isArray(data) || data.length === 0) return '';
  const indices = [];
  for (let i = 0; i < data.length; i++) {
    if (isFullWidth(data[i], i)) indices.push(i);
  }
  return indices.join(':');
}

export function decodeListColumns(flags) {
  return (((flags >>> LIST_COLUMNS_SHIFT) & LIST_COLUMNS_MASK) + 1) | 0;
}

export function isMasonryListFlags(flags) {
  return (flags & LIST_FLAG_MASONRY) !== 0;
}

export function encodeListFlags({ estimatedItemHeight, stickyToBottom, alignToEnd, inverted, layout, numColumns, onVisibleItemsChange }) {
  let flags = typeof onVisibleItemsChange === 'function' ? LIST_FLAG_VISIBLE_ITEMS : 0;
  if (estimatedItemHeight !== undefined) flags |= LIST_FLAG_DYNAMIC_HEIGHT;
  if (stickyToBottom === true) flags |= LIST_FLAG_STICKY_BOTTOM;
  if (alignToEnd === true) flags |= LIST_FLAG_ALIGN_END;
  if (inverted === true) flags |= LIST_FLAG_INVERTED;
  if (layout === 'masonry') {
    flags |= LIST_FLAG_MASONRY;
    const cols = resolveListColumns({ layout, numColumns });
    flags |= ((cols - 1) & LIST_COLUMNS_MASK) << LIST_COLUMNS_SHIFT;
  }
  return flags;
}

export function usesTimelineScrollport(props, { hasRef = false } = {}) {
  return (
    props.estimatedItemHeight !== undefined ||
    props.stickyToBottom === true ||
    props.alignToEnd === true ||
    props.inverted === true ||
    isMasonryLayout(props) ||
    props.onScroll !== undefined ||
    props.onVisibleItemsChange !== undefined ||
    props.ref != null ||
    hasRef
  );
}

export function validateListProp(key, value, { allowOctaneExtras = false } = {}) {
  const allowed = allowOctaneExtras ? [...SHARED_LIST_PROPS, ...OCTANE_EXTRA_LIST_PROPS] : SHARED_LIST_PROPS;
  if (!allowed.includes(key)) {
    const rewrite =
      key === 'getItemLayout'
        ? 'Pass a fixed itemHeight in px (or estimatedItemHeight for variable-height rows).'
        : key === 'extraData'
          ? 'Read the current props or state in your renderItem callback.'
          : key === 'initialNumToRender'
            ? 'Set initialCount to the number of rows to bake.'
            : `Use one fixed-height column (or a bounded dynamic-height / masonry scrollport) with ${SHARED_LIST_PROPS.join(', ')}.`;
    throw new Error(`Unsupported List prop "${key}". ${rewrite}`);
  }
  if (value === undefined) return;
  if (key === 'itemHeight' && !(Number.isFinite(value) && value > 0)) {
    throw new Error('List itemHeight must be a positive finite number. Give every row the same height in px.');
  }
  if (key === 'estimatedItemHeight' && !(Number.isFinite(value) && value > 0)) {
    throw new Error(
      'List estimatedItemHeight must be a positive finite number in px. Use it to estimate unmeasured variable-height rows.',
    );
  }
  if (key === 'overscan' && !(Number.isFinite(value) && value >= 0)) {
    throw new Error('List overscan must be a finite nonnegative number of viewports.');
  }
  // One slot number is no slot: with it a host asks for the rows that get another item.
  if (
    (key === 'initialCount' || key === 'poolSize') &&
    !(Number.isSafeInteger(value) && value > 0 && value < LIST_ASKS_FOR_ITEMS)
  ) {
    throw new Error(
      `List ${key} must be a positive integer below ${LIST_ASKS_FOR_ITEMS}. Use a deterministic row count for the first frame.`,
    );
  }
  if (key === 'layout' && value !== 'list' && value !== 'masonry') {
    throw new Error('List layout must be "list" or "masonry".');
  }
  if (key === 'numColumns') {
    if (!(Number.isSafeInteger(value) && value >= 1 && value <= LIST_MAX_COLUMNS)) {
      throw new Error(`List numColumns must be an integer between 1 and ${LIST_MAX_COLUMNS}.`);
    }
  }
  if (
    (key === 'renderItem' ||
      key === 'keyExtractor' ||
      key === 'isFullWidth' ||
      key === 'onScroll' ||
      key === 'onVisibleItemsChange' ||
      key === 'renderSlot') &&
    typeof value !== 'function'
  ) {
    throw new Error(`List ${key} must be a function.`);
  }
  if (key === 'data' && !Array.isArray(value)) {
    throw new Error('List data must be an array. Use an empty array while data is loading.');
  }
  if (
    (key === 'recycleItems' ||
      key === 'recycleViews' ||
      key === 'stickyToBottom' ||
      key === 'alignToEnd' ||
      key === 'inverted') &&
    typeof value !== 'boolean'
  ) {
    throw new Error(`List ${key} must be true or false.`);
  }
  if ((key === 'className' || key === 'class') && typeof value !== 'string') {
    throw new Error(`List ${key} must be a string.`);
  }
  if (key === 'style') {
    const valid = (value !== null && typeof value === 'object') || (allowOctaneExtras && typeof value === 'string');
    if (!valid) throw new Error('List style must be a style object or array.');
  }
  if (key === 'ref' && value !== null && typeof value !== 'function' && typeof value !== 'object') {
    throw new Error('List ref must be a ref object or callback function.');
  }
}

export function validateListProps(props, options = {}) {
  const { allowOctaneExtras = false, hasRef = false } = options;
  if (props.data === undefined) throw new Error('List requires data. Pass data explicitly.');
  if (props.renderItem === undefined && !(allowOctaneExtras && props.renderSlot !== undefined)) {
    throw new Error('List requires renderItem. Pass renderItem explicitly.');
  }
  const hasFixed = props.itemHeight !== undefined;
  const hasEstimated = props.estimatedItemHeight !== undefined;
  if (!hasFixed && !hasEstimated) {
    throw new Error(
      'List requires itemHeight or estimatedItemHeight. Pass itemHeight for equal rows or estimatedItemHeight for dynamic rows.',
    );
  }
  if (hasFixed && hasEstimated) {
    throw new Error('List accepts either itemHeight or estimatedItemHeight, not both.');
  }
  for (const [key, value] of Object.entries(props)) {
    validateListProp(key, value, options);
  }
  if (!isMasonryLayout(props) && props.numColumns !== undefined && props.numColumns > 1) {
    throw new Error('List numColumns > 1 requires layout="masonry" with a bounded style scrollport.');
  }
  if (!isMasonryLayout(props) && props.isFullWidth !== undefined) {
    throw new Error('List isFullWidth requires layout="masonry" with a bounded style scrollport.');
  }
  if (
    isMasonryLayout(props) &&
    (props.stickyToBottom === true || props.alignToEnd === true || props.inverted === true)
  ) {
    throw new Error('Masonry List does not support stickyToBottom, alignToEnd, or inverted.');
  }
  if (usesTimelineScrollport(props, { hasRef }) && props.style == null) {
    throw new Error(
      'List with estimatedItemHeight, layout="masonry", stickyToBottom, alignToEnd, inverted, onScroll, onVisibleItemsChange, or ref requires an explicit style (such as style={{ flex: 1 }} or style={{ height: 400 }}) so it owns its scrollport.',
    );
  }
}
