// @radix-ui/react-roving-focus on native targets. Implements keyboard roving tabindex navigation
// (ArrowLeft/Right/Up/Down/Home/End, optional loop, RTL awareness) without CustomEvent or onMouseDown.
import * as React from 'react';
import { composeEventHandlers } from '@radix-ui/primitive';
import { createCollection } from '@radix-ui/react-collection';
import { createContextScope } from '@radix-ui/react-context';
import { useId } from '@radix-ui/react-id';
import { Primitive } from '@radix-ui/react-primitive';
import { useCallbackRef } from '@radix-ui/react-use-callback-ref';
import { useControllableState } from '@radix-ui/react-use-controllable-state';
import { useDirection } from '@radix-ui/react-direction';
import { jsx } from 'react/jsx-runtime';

const GROUP_NAME = 'RovingFocusGroup';
const [Collection, useCollection, createCollectionScope] = createCollection(GROUP_NAME);
const [createRovingFocusGroupContext, createRovingFocusGroupScope] = createContextScope(GROUP_NAME, [
  createCollectionScope,
]);
const [RovingFocusProvider, useRovingFocusContext] = createRovingFocusGroupContext(GROUP_NAME);

const MAP_KEY_TO_FOCUS_INTENT = {
  ArrowLeft: 'prev',
  ArrowUp: 'prev',
  ArrowRight: 'next',
  ArrowDown: 'next',
  PageUp: 'first',
  Home: 'first',
  PageDown: 'last',
  End: 'last',
};

function getDirectionAwareKey(key, dir) {
  if (dir !== 'rtl') return key;
  return key === 'ArrowLeft' ? 'ArrowRight' : key === 'ArrowRight' ? 'ArrowLeft' : key;
}

function getFocusIntent(event, orientation, dir) {
  const key = getDirectionAwareKey(event.key, dir);
  if (orientation === 'vertical' && (key === 'ArrowLeft' || key === 'ArrowRight')) return undefined;
  if (orientation === 'horizontal' && (key === 'ArrowUp' || key === 'ArrowDown')) return undefined;
  return MAP_KEY_TO_FOCUS_INTENT[key];
}

function focusFirst(candidates) {
  for (const candidate of candidates) {
    if (candidate && typeof candidate.focus === 'function') {
      candidate.focus();
      return;
    }
  }
}

function wrapArray(array, startIndex) {
  return array.map((_, index) => array[(startIndex + index) % array.length]);
}

const RovingFocusGroupImpl = React.forwardRef(function RovingFocusGroupImpl(props, forwardedRef) {
  const {
    __scopeRovingFocusGroup,
    orientation,
    loop = false,
    dir,
    currentTabStopId: currentTabStopIdProp,
    defaultCurrentTabStopId,
    onCurrentTabStopIdChange,
    onEntryFocus,
    preventScrollOnEntryFocus: _preventScroll,
    ...groupProps
  } = props;
  const direction = useDirection(dir);
  const [currentTabStopId, setCurrentTabStopId] = useControllableState({
    prop: currentTabStopIdProp,
    defaultProp: defaultCurrentTabStopId ?? null,
    onChange: onCurrentTabStopIdChange,
    caller: GROUP_NAME,
  });
  const [isTabbingBackOut, setIsTabbingBackOut] = React.useState(false);
  const handleEntryFocus = useCallbackRef(onEntryFocus);
  const getItems = useCollection(__scopeRovingFocusGroup);
  const isClickFocusRef = React.useRef(false);
  const [focusableItemsCount, setFocusableItemsCount] = React.useState(0);

  return jsx(RovingFocusProvider, {
    scope: __scopeRovingFocusGroup,
    orientation,
    dir: direction,
    loop,
    currentTabStopId,
    onItemFocus: React.useCallback((tabStopId) => setCurrentTabStopId(tabStopId), [setCurrentTabStopId]),
    onItemShiftTab: React.useCallback(() => setIsTabbingBackOut(true), []),
    onFocusableItemAdd: React.useCallback(() => setFocusableItemsCount((prev) => prev + 1), []),
    onFocusableItemRemove: React.useCallback(() => setFocusableItemsCount((prev) => prev - 1), []),
    children: jsx(Primitive.div, {
      tabIndex: isTabbingBackOut || focusableItemsCount === 0 ? -1 : 0,
      'data-orientation': orientation,
      ...groupProps,
      ref: forwardedRef,
      onPointerDown: composeEventHandlers(props.onPointerDown, () => {
        isClickFocusRef.current = true;
      }),
      onFocus: composeEventHandlers(props.onFocus, (event) => {
        const isKeyboardFocus = !isClickFocusRef.current;
        if (event.target === event.currentTarget && isKeyboardFocus && !isTabbingBackOut) {
          let prevented = false;
          handleEntryFocus?.({
            type: 'rovingFocusGroup.onEntryFocus',
            get defaultPrevented() {
              return prevented;
            },
            preventDefault() {
              prevented = true;
            },
          });
          if (!prevented) {
            const items = getItems().filter((item) => item.focusable);
            const activeItem = items.find((item) => item.active);
            const currentItem = items.find((item) => item.id === currentTabStopId);
            const candidateItems = [activeItem, currentItem, ...items].filter(Boolean);
            focusFirst(candidateItems.map((item) => item.ref.current));
          }
        }
        isClickFocusRef.current = false;
      }),
      onBlur: composeEventHandlers(props.onBlur, () => setIsTabbingBackOut(false)),
    }),
  });
});

export const RovingFocusGroup = React.forwardRef(function RovingFocusGroup(props, forwardedRef) {
  return jsx(Collection.Provider, {
    scope: props.__scopeRovingFocusGroup,
    children: jsx(RovingFocusGroupImpl, { ...props, ref: forwardedRef }),
  });
});
RovingFocusGroup.displayName = GROUP_NAME;

const ITEM_NAME = 'RovingFocusGroupItem';
export const RovingFocusGroupItem = React.forwardRef(function RovingFocusGroupItem(props, forwardedRef) {
  const { __scopeRovingFocusGroup, focusable = true, active = false, tabStopId, children, ...itemProps } = props;
  const autoId = useId();
  const id = tabStopId || autoId;
  const context = useRovingFocusContext(ITEM_NAME, __scopeRovingFocusGroup);
  const isCurrentTabStop = context.currentTabStopId === id;
  const getItems = useCollection(__scopeRovingFocusGroup);
  const { onFocusableItemAdd, onFocusableItemRemove, currentTabStopId } = context;

  React.useEffect(() => {
    if (focusable) {
      onFocusableItemAdd();
      return () => onFocusableItemRemove();
    }
  }, [focusable, onFocusableItemAdd, onFocusableItemRemove]);

  return jsx(Collection.ItemSlot, {
    scope: __scopeRovingFocusGroup,
    id,
    focusable,
    active,
    children: jsx(Primitive.span, {
      tabIndex: isCurrentTabStop ? 0 : -1,
      'data-orientation': context.orientation,
      ...itemProps,
      ref: forwardedRef,
      onPointerDown: composeEventHandlers(props.onPointerDown, (event) => {
        if (!focusable) event.preventDefault();
        else context.onItemFocus(id);
      }),
      onFocus: composeEventHandlers(props.onFocus, () => context.onItemFocus(id)),
      onKeyDown: composeEventHandlers(props.onKeyDown, (event) => {
        if (event.key === 'Tab' && event.shiftKey) {
          context.onItemShiftTab();
          return;
        }
        if (event.target !== event.currentTarget) return;
        const focusIntent = getFocusIntent(event, context.orientation, context.dir);
        if (focusIntent !== undefined) {
          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          const items = getItems().filter((item) => item.focusable);
          let candidateNodes = items.map((item) => item.ref.current);
          if (focusIntent === 'last') {
            candidateNodes.reverse();
          } else if (focusIntent === 'prev' || focusIntent === 'next') {
            if (focusIntent === 'prev') candidateNodes.reverse();
            const currentIndex = candidateNodes.indexOf(event.currentTarget);
            candidateNodes = context.loop
              ? wrapArray(candidateNodes, currentIndex + 1)
              : candidateNodes.slice(currentIndex + 1);
          }
          focusFirst(candidateNodes);
        }
      }),
      children:
        typeof children === 'function'
          ? children({ isCurrentTabStop, hasTabStop: currentTabStopId != null })
          : children,
    }),
  });
});
RovingFocusGroupItem.displayName = ITEM_NAME;

export const Root = RovingFocusGroup;
export const Item = RovingFocusGroupItem;
export { createRovingFocusGroupScope };
