import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  LIST_FLAG_ALIGN_END,
  LIST_FLAG_DYNAMIC_HEIGHT,
  LIST_FLAG_INVERTED,
  LIST_FLAG_STICKY_BOTTOM,
  encodeListFlags,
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
