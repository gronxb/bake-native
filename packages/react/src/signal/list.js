// Native virtualized List backed by direct platform recyclers:
// Android BakeRecyclerList (RecyclerView) / iOS BakeCollectionList (UICollectionView) / GPUI virtual list.
// Preserves cold-start baked first frame with `viewsCreatedOnAdopt = 0` and isolated per-slot `onBind`/`onUnbind`.

import { createElement, memo, useCallback, useRef, useState } from 'react';
import { flattenStyle } from '@bake-native/core/host';

import { useNativeHost } from '../host-target.js';

const ListSlot = memo(function ListSlot({
  slotIndex,
  data,
  itemHeight,
  horizontal,
  renderItem,
  ItemSeparatorComponent,
  bindMapRef,
  activeMapRef,
}) {
  const native = useNativeHost();
  const [rowIndex, setRowIndex] = useState(slotIndex);

  bindMapRef.current[slotIndex] = setRowIndex;

  const slotStyle = horizontal
    ? { position: 'absolute', top: 0, bottom: 0, left: 0, width: itemHeight }
    : { position: 'absolute', left: 0, right: 0, top: 0, height: itemHeight };

  const inRange = rowIndex >= 0 && rowIndex < data.length;
  const content = inRange
    ? renderItem({
        item: data[rowIndex],
        index: rowIndex,
        slotIndex,
        activeMapRef,
        separators: {
          highlight() {},
          unhighlight() {},
          updateProps() {},
        },
      })
    : null;

  const sep =
    inRange && ItemSeparatorComponent && rowIndex < data.length - 1 ? createElement(ItemSeparatorComponent) : null;

  return createElement(
    native ? 'bake-container' : 'div',
    { style: native ? slotStyle : { position: 'relative', height: itemHeight } },
    content,
    sep,
  );
});

export function List({
  data = [],
  itemHeight = 64,
  renderItem,
  poolSize: poolSizeProp = 20,
  horizontal = false,
  ItemSeparatorComponent,
  style,
  ...rest
}) {
  const count = data ? data.length : 0;
  const poolSize = Math.min(count, poolSizeProp);

  const bindMapRef = useRef(new Array(poolSize));
  const rowMapRef = useRef(null);
  const activeMapRef = useRef(null);

  if (rowMapRef.current === null || rowMapRef.current.length !== poolSize) {
    const rows = new Int32Array(poolSize);
    const active = new Uint8Array(poolSize);
    for (let i = 0; i < poolSize; i++) {
      rows[i] = i;
      active[i] = i < 14 ? 1 : 0;
    }
    rowMapRef.current = rows;
    activeMapRef.current = active;
  }

  const onBind = useCallback(
    (slotIndex, rowPos) => {
      if (slotIndex < 0 || slotIndex >= poolSize) return;
      activeMapRef.current[slotIndex] = 1;
      if (rowMapRef.current[slotIndex] !== rowPos) {
        rowMapRef.current[slotIndex] = rowPos;
        const setter = bindMapRef.current[slotIndex];
        if (setter) setter(rowPos);
      }
    },
    [poolSize],
  );

  const onUnbind = useCallback(
    (slotIndex) => {
      if (slotIndex < 0 || slotIndex >= poolSize) return;
      activeMapRef.current[slotIndex] = 0;
    },
    [poolSize],
  );

  const slots = new Array(poolSize);
  for (let i = 0; i < poolSize; i++) {
    slots[i] = createElement(ListSlot, {
      key: i,
      slotIndex: i,
      data,
      itemHeight,
      horizontal,
      renderItem,
      ItemSeparatorComponent,
      bindMapRef,
      activeMapRef,
    });
  }

  const native = useNativeHost();
  const listProps = native
    ? {
        ...rest,
        style: [{ flex: 1 }, style],
        listItemCount: count,
        listItemHeight: itemHeight,
        listHorizontal: horizontal,
        onBind,
        onUnbind,
      }
    : {
        ...rest,
        style: flattenStyle(
          [{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: horizontal ? 'row' : 'column' }, style],
          {},
        ),
      };
  return createElement(native ? 'bake-list' : 'div', listProps, slots);
}
