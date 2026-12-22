// Keyboard-aware building blocks for React on every target: frame-by-frame keyboard handlers, a
// scroll view that keeps the focused field above the keyboard, and a toolbar that moves between
// fields. They read the core's keyboard (platform.js Keyboard: the host's __bakeKeyboard events on
// native, browser viewport on the web) and focused text field (FocusedInput), and position with the
// web's own element APIs (getBoundingClientRect, scrollTo), so they hold no per-platform code.

import { createElement, forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { FocusedInput, Keyboard, KeyboardController } from '@bake-native/core';
import { keyboardPhaseListener, settledKeyboardHeight } from '@bake-native/core/host';
import { useNativeHost } from './host-target.js';
import { useKeyboardFrame, useKeyboardState } from './components.js';

/** The focused text field, re-rendering when it changes. */
function useFocusedField() {
  const [field, setField] = useState(() => FocusedInput.current());
  useEffect(() => {
    setField(FocusedInput.current());
    const sub = FocusedInput.addListener(setField);
    return () => sub.remove();
  }, []);
  return field;
}

/**
 * Runs `onStart` when the keyboard starts to show or hide (with the height it moves to),
 * `onMove` on each frame of its animation, and `onEnd` once it settles. Every show and hide runs
 * onStart then onEnd, also where the platform reports only the end (the web).
 */
export function useKeyboardHandler(handlers, deps = []) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const sub = Keyboard.addListener(
      'change',
      keyboardPhaseListener(() => ref.current),
    );
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** The keyboard's current height and show progress (0 hidden, 1 shown), each animation frame. */
export function useKeyboardAnimation() {
  const kb = useKeyboardState();
  return { height: kb.height, progress: kb.progress };
}

function rectOf(field) {
  if (!field) return null;
  try {
    const r = field.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  } catch {
    return null;
  }
}

/**
 * The focused text field and its box in the viewport (`layout`, null when none has focus). The
 * box is read when focus moves and when the keyboard settles.
 */
export function useFocusedInput() {
  const target = useFocusedField();
  const kb = useKeyboardState();
  const settled = kb.state === 'didShow' || kb.state === 'didHide';
  const [layout, setLayout] = useState(() => rectOf(target));
  useEffect(() => {
    setLayout(rectOf(target));
  }, [target, settled ? kb.height : null]);
  return { target, layout };
}

/** Calls `onChangeText(text)` on each edit of whichever text field has focus. */
export function useFocusedInputHandler(handlers, deps = []) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const field = useFocusedField();
  useEffect(() => {
    if (!field || typeof field.addEventListener !== 'function') return;
    const onInput = (e) => {
      const value = e?.target?.value ?? field.value;
      if (typeof value === 'string') ref.current?.onChangeText?.({ text: value, target: field });
    };
    field.addEventListener('input', onInput);
    return () => field.removeEventListener('input', onInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, ...deps]);
}

function assignRef(ref, value) {
  if (typeof ref === 'function') ref(value);
  else if (ref && typeof ref === 'object') ref.current = value;
}

function withViewMarker(cls, native) {
  if (native) return cls;
  return typeof cls === 'string' && cls ? `bake-view ${cls}` : 'bake-view';
}

/**
 * A vertical scroll view that keeps the focused text field inside it above the keyboard:
 * `bottomOffset` px clear of the keyboard's top as the keyboard shows and as focus moves between
 * fields. Its content gains bottom padding of the keyboard's height (+ `extraKeyboardSpace`) so
 * the last field can scroll above it. When the keyboard hides it scrolls back to where it was,
 * unless `disableScrollOnKeyboardHide`.
 */
export const KeyboardAwareScrollView = forwardRef(function KeyboardAwareScrollView(
  {
    bottomOffset = 0,
    extraKeyboardSpace = 0,
    disableScrollOnKeyboardHide = false,
    enabled = true,
    style,
    className,
    contentContainerStyle,
    contentContainerClassName,
    testID,
    children,
  },
  ref,
) {
  const scrollRef = useRef(null);
  const session = useRef({});
  const { kb, direct } = useKeyboardFrame(enabled, true, true);
  const field = useFocusedField();

  const open = enabled && kb.visible;
  const pad = open && !direct ? settledKeyboardHeight(kb) + bottomOffset + extraKeyboardSpace : 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (el)
      Keyboard._syncScroll(session.current, el, field, open ? kb : null, bottomOffset, disableScrollOnKeyboardHide);
  }, [open, kb, field, bottomOffset, disableScrollOnKeyboardHide]);

  const setRef = useCallback(
    (el) => {
      scrollRef.current = el;
      assignRef(ref, el);
    },
    [ref],
  );

  const native = useNativeHost();
  return createElement(
    native ? 'bake-scroll' : 'div',
    {
      ref: setRef,
      className: withViewMarker(className, native),
      'data-testid': testID,
      style: {
        display: 'flex',
        flexDirection: 'column',
        flexGrow: 1,
        flexShrink: 1,
        minHeight: 0,
        overflowY: 'auto',
        ...style,
      },
    },
    createElement(
      native ? 'bake-container' : 'div',
      {
        'data-bake-ime': direct && enabled ? `6:${bottomOffset + extraKeyboardSpace}` : undefined,
        className: withViewMarker(contentContainerClassName, native),
        style: {
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          ...contentContainerStyle,
          paddingBottom: pad > 0 ? pad : contentContainerStyle?.paddingBottom,
        },
      },
      children,
    ),
  );
});

const TOOLBAR = {
  bar: {
    position: 'fixed',
    left: 0,
    right: 0,
    bottom: 0,
    height: 44,
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 8,
    paddingRight: 8,
    backgroundColor: '#f2f2f5',
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: '#d4d4d8',
  },
  arrow: {
    width: 40,
    height: 36,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    backgroundColor: 'transparent',
    fontSize: 20,
    color: '#0a64d6',
  },
  content: { flexGrow: 1, flexShrink: 1, display: 'flex', flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  done: {
    height: 36,
    paddingLeft: 12,
    paddingRight: 12,
    borderWidth: 0,
    backgroundColor: 'transparent',
    fontSize: 16,
    fontWeight: '600',
    color: '#0a64d6',
  },
};

/**
 * A bar that rides on top of the keyboard while it shows: previous / next field arrows (in
 * document order, disabled at either end), optional `content` in the middle and a Done button
 * that hides the keyboard. `offset.opened` lifts it less (px) while the keyboard shows.
 */
export function KeyboardToolbar({
  content = null,
  showArrows = true,
  doneText = 'Done',
  onNextCallback,
  onPrevCallback,
  onDoneCallback,
  enabled = true,
  offset,
  style,
  className,
  testID = 'keyboard-toolbar',
}) {
  const { kb, direct } = useKeyboardFrame(enabled, true, true);
  const field = useFocusedField();
  if (!enabled || !kb.visible) return null;
  const opened = Number.isFinite(offset?.opened) ? offset.opened : 0;
  const barHeight = Number.isFinite(style?.height) && style.height >= 0 ? style.height : TOOLBAR.bar.height;
  const lift = Math.max(0, kb.height - opened);
  const canPrev = field != null && KeyboardController.canFocus('prev');
  const canNext = field != null && KeyboardController.canFocus('next');
  const press = (fn, run) => (e) => {
    fn?.(e);
    if (!e?.defaultPrevented) run();
  };
  const native = useNativeHost();
  const button = (label, text, disabled, onClick, extra) =>
    createElement(
      native ? 'bake-container' : 'button',
      {
        ...(native ? { role: 'button', 'data-bake-button': true } : { type: 'button' }),
        'aria-label': label,
        'data-testid': `${testID}-${label.toLowerCase().replace(/\s+/g, '-')}`,
        disabled,
        onClick: disabled ? undefined : onClick,
        style: { ...(extra ?? TOOLBAR.arrow), opacity: disabled ? 0.35 : 1 },
        // Keep the field focused until the toolbar action transfers or dismisses it.
        onPointerDown: (e) => e.preventDefault(),
      },
      text,
    );
  return createElement(
    native ? 'bake-container' : 'div',
    {
      className,
      role: 'toolbar',
      'aria-label': 'Keyboard toolbar',
      'data-testid': testID,
      'data-bake-ime': direct ? `5:${opened}:${barHeight}` : undefined,
      ref: direct ? undefined : Keyboard._webLift(-lift + barHeight * (1 - kb.progress)),
      style: { ...TOOLBAR.bar, ...style },
    },
    showArrows
      ? button(
          'Previous field',
          '↑',
          !canPrev,
          press(onPrevCallback, () => KeyboardController.setFocusTo('prev')),
        )
      : null,
    showArrows
      ? button(
          'Next field',
          '↓',
          !canNext,
          press(onNextCallback, () => KeyboardController.setFocusTo('next')),
        )
      : null,
    createElement(native ? 'bake-container' : 'div', { style: TOOLBAR.content }, content),
    button(
      'Done',
      doneText,
      false,
      press(onDoneCallback, () => KeyboardController.dismiss()),
      TOOLBAR.done,
    ),
  );
}
