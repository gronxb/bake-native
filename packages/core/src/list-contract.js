// Shared fail-closed <List> prop contract and bitflag encoder used by both
// @bake-native/react and @bake-native/octane (and their build-time compiler checks).

export const LIST_FLAG_DYNAMIC_HEIGHT = 1 << 0;
export const LIST_FLAG_STICKY_BOTTOM = 1 << 1;
export const LIST_FLAG_ALIGN_END = 1 << 2;
export const LIST_FLAG_INVERTED = 1 << 3;

export const STICKY_BOTTOM_THRESHOLD = 24;

/** A slot that does not exist. A native list binds it to row 0 when an empty row has no slot, and to row 1 when it
 * has no empty row any more. In between it hears which rows get another item: `data-bake-list-changed`. Row 2: a
 * run of empty rows near the screen has no slot. */
export const LIST_ASKS_FOR_ITEMS = 0xffff;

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
  'onScroll',
  'className',
  'style',
];

export const OCTANE_EXTRA_LIST_PROPS = ['class', 'poolSize', 'renderSlot', 'ref'];

export const requiredListProps = ['data', 'renderItem'];

export function encodeListFlags({ estimatedItemHeight, stickyToBottom, alignToEnd, inverted }) {
  let flags = 0;
  if (estimatedItemHeight !== undefined) flags |= LIST_FLAG_DYNAMIC_HEIGHT;
  if (stickyToBottom === true) flags |= LIST_FLAG_STICKY_BOTTOM;
  if (alignToEnd === true) flags |= LIST_FLAG_ALIGN_END;
  if (inverted === true) flags |= LIST_FLAG_INVERTED;
  return flags;
}

export function usesTimelineScrollport(props, { hasRef = false } = {}) {
  return (
    props.estimatedItemHeight !== undefined ||
    props.stickyToBottom === true ||
    props.alignToEnd === true ||
    props.inverted === true ||
    props.onScroll !== undefined ||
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
            : `Use one fixed-height column (or a bounded dynamic-height scrollport with estimatedItemHeight) with ${SHARED_LIST_PROPS.join(', ')}.`;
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
  if ((key === 'initialCount' || key === 'poolSize') && !(Number.isSafeInteger(value) && value > 0)) {
    throw new Error(`List ${key} must be a positive integer. Use a deterministic row count for the first frame.`);
  }
  if (
    (key === 'renderItem' || key === 'keyExtractor' || key === 'onScroll' || key === 'renderSlot') &&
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
  if (usesTimelineScrollport(props, { hasRef }) && props.style == null) {
    throw new Error(
      'List with estimatedItemHeight, stickyToBottom, alignToEnd, inverted, onScroll, or ref requires an explicit style (such as style={{ flex: 1 }} or style={{ height: 400 }}) so it owns its scrollport.',
    );
  }
}
