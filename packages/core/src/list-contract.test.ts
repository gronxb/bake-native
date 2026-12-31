import assert from 'node:assert/strict';
import { test } from 'vitest';
import { LIST_ASKS_FOR_ITEMS } from './signal/schema.js';
import {
  LIST_FLAG_ALIGN_END,
  LIST_FLAG_DYNAMIC_HEIGHT,
  LIST_FLAG_INVERTED,
  LIST_FLAG_MASONRY,
  LIST_FLAG_STICKY_BOTTOM,
  decodeListColumns,
  encodeFullWidthRows,
  encodeListFlags,
  isMasonryListFlags,
  resolveListGaps,
  validateListProp,
  validateListProps,
} from './list-contract.js';

const base = { data: ['a', 'b'], renderItem: () => null };

test('encodeListFlags encodes dynamic/sticky/align/inverted bitmask deterministically', () => {
  assert.equal(encodeListFlags({}), 0);
  assert.equal(
    encodeListFlags({
      estimatedItemHeight: 64,
      stickyToBottom: true,
      alignToEnd: true,
      inverted: true,
    }),
    LIST_FLAG_DYNAMIC_HEIGHT | LIST_FLAG_STICKY_BOTTOM | LIST_FLAG_ALIGN_END | LIST_FLAG_INVERTED,
  );
});

test('validateListProps accepts valid fixed and dynamic timeline configurations', () => {
  assert.doesNotThrow(() => validateListProps({ ...base, itemHeight: 48 }));
  assert.doesNotThrow(() =>
    validateListProps({
      ...base,
      estimatedItemHeight: 72,
      stickyToBottom: true,
      alignToEnd: true,
      inverted: false,
      onScroll: () => {},
      style: { flex: 1 },
    }),
  );
});

test('validateListProps fails closed on missing, conflicting, or invalid props', () => {
  assert.throws(() => validateListProps({ ...base }), /itemHeight or estimatedItemHeight/);
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, estimatedItemHeight: 48, style: { flex: 1 } }),
    /either itemHeight or estimatedItemHeight, not both/,
  );
  assert.throws(() => validateListProps({ ...base, estimatedItemHeight: 64 }), /requires an explicit style/);
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, stickyToBottom: true }),
    /requires an explicit style/,
  );
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, inverted: 'yes' as any, style: { flex: 1 } }),
    /inverted must be true or false/,
  );
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, onScroll: 123 as any, style: { flex: 1 } }),
    /onScroll must be a function/,
  );
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, horizontal: true } as any),
    /Unsupported List prop "horizontal"/,
  );
});

test('no List has the slot that a host binds to speak of its empty rows', () => {
  for (const key of ['initialCount', 'poolSize']) {
    const set = (value: number) => () => validateListProp(key, value, { allowOctaneExtras: true });
    assert.doesNotThrow(set(LIST_ASKS_FOR_ITEMS - 1));
    for (const value of [LIST_ASKS_FOR_ITEMS, LIST_ASKS_FOR_ITEMS + 1]) {
      assert.throws(set(value), new RegExp(`${key} must be a positive integer below 65535`));
    }
  }
});

test('masonry flags, column encoding, CSS gap resolution, and fail-closed validation', () => {
  const flags2 = encodeListFlags({ estimatedItemHeight: 200, layout: 'masonry' });
  assert.equal(isMasonryListFlags(flags2), true);
  assert.equal(decodeListColumns(flags2), 2);
  assert.ok((flags2 & LIST_FLAG_MASONRY) !== 0);
  assert.ok((flags2 & LIST_FLAG_DYNAMIC_HEIGHT) !== 0);

  const flags4 = encodeListFlags({ estimatedItemHeight: 200, layout: 'masonry', numColumns: 4 });
  assert.equal(decodeListColumns(flags4), 4);
  assert.equal(isMasonryListFlags(0), false);
  assert.equal(decodeListColumns(0), 1);

  assert.deepEqual(resolveListGaps({ gap: 8 }), { columnGap: 8, rowGap: 8 });
  assert.deepEqual(resolveListGaps([{ gap: 12 }, { rowGap: 20 }]), { columnGap: 12, rowGap: 20 });
  assert.deepEqual(resolveListGaps({ flex: 1 }, { columnGap: '14px', rowGap: 'normal' }), { columnGap: 14, rowGap: 0 });

  assert.doesNotThrow(() =>
    validateListProps({
      ...base,
      estimatedItemHeight: 200,
      layout: 'masonry',
      numColumns: 3,
      style: { flex: 1, gap: 8 },
    }),
  );

  // numColumns > 1 requires layout="masonry"
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, numColumns: 2, style: { flex: 1 } }),
    /numColumns > 1 requires layout="masonry"/,
  );
  // invalid layout value fails closed
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, layout: 'grid', style: { flex: 1 } }),
    /List layout must be "list" or "masonry"/,
  );
  // layout="masonry" requires style
  assert.throws(() => validateListProps({ ...base, itemHeight: 48, layout: 'masonry' }), /requires an explicit style/);
  // layout="masonry" rejects incompatible timeline flags
  assert.throws(
    () =>
      validateListProps({ ...base, estimatedItemHeight: 200, layout: 'masonry', inverted: true, style: { flex: 1 } }),
    /Masonry List does not support/,
  );
  assert.throws(
    () =>
      validateListProps({
        ...base,
        estimatedItemHeight: 200,
        layout: 'masonry',
        stickyToBottom: true,
        style: { flex: 1 },
      }),
    /Masonry List does not support/,
  );
  assert.throws(
    () =>
      validateListProps({ ...base, estimatedItemHeight: 200, layout: 'masonry', numColumns: 0, style: { flex: 1 } }),
    /numColumns must be an integer between 1 and 64/,
  );
  // RN-legacy columnWrapperStyle is rejected (use CSS gap/columnGap/rowGap on style/className)
  assert.throws(
    () =>
      validateListProps({
        ...base,
        estimatedItemHeight: 200,
        layout: 'masonry',
        columnWrapperStyle: { gap: 8 },
        style: { flex: 1 },
      }),
    /Unsupported List prop "columnWrapperStyle"/,
  );
});

test('isFullWidth validation and encodeFullWidthRows snapshot encoding', () => {
  const isFullWidth = (item: any, index: number) => item?.type !== 'card' && index % 2 === 0;

  // Accepted on masonry (including numColumns = 1)
  assert.doesNotThrow(() =>
    validateListProps({
      ...base,
      estimatedItemHeight: 150,
      layout: 'masonry',
      numColumns: 2,
      isFullWidth,
      style: { flex: 1 },
    }),
  );
  assert.doesNotThrow(() =>
    validateListProps({
      ...base,
      itemHeight: 80,
      layout: 'masonry',
      numColumns: 1,
      isFullWidth,
      style: { flex: 1 },
    }),
  );
  // Undefined isFullWidth on list is allowed (optional)
  assert.doesNotThrow(() => validateListProps({ ...base, itemHeight: 48, layout: 'list', isFullWidth: undefined }));

  // Rejected outside masonry
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, isFullWidth, style: { flex: 1 } }),
    /isFullWidth requires layout="masonry"/,
  );
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, layout: 'list', isFullWidth, style: { flex: 1 } }),
    /isFullWidth requires layout="masonry"/,
  );
  // Rejected without style on masonry
  assert.throws(
    () => validateListProps({ ...base, itemHeight: 48, layout: 'masonry', isFullWidth }),
    /requires an explicit style/,
  );
  // Non-function values rejected
  for (const bad of [true, false, 123, 'yes', null, [], {}]) {
    assert.throws(
      () =>
        validateListProps({
          ...base,
          estimatedItemHeight: 150,
          layout: 'masonry',
          isFullWidth: bad as any,
          style: { flex: 1 },
        }),
      /List isFullWidth must be a function/,
    );
  }

  // encodeFullWidthRows contract: sorted colon-separated 0-based indices, '' clears, undefined when omitted
  const feed = [
    { id: 'h', type: 'header' },
    { id: 'c0', type: 'card' },
    { id: 'c1', type: 'card' },
    { id: 's0', type: 'section' },
    { id: 'c2', type: 'card' },
    { id: 'f', type: 'footer' },
  ];
  assert.equal(encodeFullWidthRows(feed, undefined), undefined);
  assert.equal(
    encodeFullWidthRows(feed, (item) => item.type !== 'card'),
    '0:3:5',
  );
  assert.equal(
    encodeFullWidthRows(feed, (_item, i) => i === 0 || i === 5),
    '0:5',
  );
  assert.equal(
    encodeFullWidthRows(feed, () => true),
    '0:1:2:3:4:5',
  );
  assert.equal(
    encodeFullWidthRows(feed, () => false),
    '',
  );
  assert.equal(
    encodeFullWidthRows([], () => true),
    '',
  );
});
