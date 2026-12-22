import { Box } from './ui/bindings.tsrx';
// Keyboard-aware building blocks for Octane, matching @bake-native/react's keyboard.js: frame-by-
// frame keyboard handlers, a scroll view that keeps the focused field above the keyboard, and a
// toolbar that moves between fields. The logic lives in @bake-native/core (Keyboard,
// FocusedInput, KeyboardController, keyboardPhaseListener); this file binds it.

import { useEffect, useRef, useState } from 'octane';
import { FocusedInput, Keyboard, KeyboardController } from '@bake-native/core';
import { keyboardPhaseListener, settledKeyboardHeight } from '@bake-native/core/host';
import { withDefaults } from './style.js';
import { plainStyle } from './style-binding.js';
import { useKeyboardFrame, useKeyboardState } from './hooks.tsrx';

const WEB = import.meta.env.BAKE_TARGET === 'web';

function useFocusedField() {
  const [field, setField] = useState(() => FocusedInput.current());
  useEffect(() => {
    setField(() => FocusedInput.current());
    const sub = FocusedInput.addListener((el) => setField(() => el));
    return () => sub.remove();
  }, []);
  return field;
}

/** onStart / onMove / onEnd of each keyboard show and hide (see @bake-native/react). */
export function useKeyboardHandler(handlers, deps = []) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const sub = Keyboard.addListener('change', keyboardPhaseListener(() => ref.current));
    return () => sub.remove();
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

/** The focused text field and its box in the viewport (null when none has focus). */
export function useFocusedInput() {
  const target = useFocusedField();
  const kb = useKeyboardState();
  const settled = kb.state === 'didShow' || kb.state === 'didHide';
  const [layout, setLayout] = useState(() => rectOf(target));
  useEffect(() => {
    setLayout(() => rectOf(target));
  }, [target, settled ? kb.height : null]);
  return { target, layout };
}

/** Calls `onChangeText({ text, target })` on each edit of whichever text field has focus. */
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
  }, [field, ...deps]);
}

/** A vertical scroll view that keeps the focused text field inside it `bottomOffset` px above the
 *  keyboard (see @bake-native/react's KeyboardAwareScrollView). */
export function KeyboardAwareScrollView(props) @{
  const scrollRef = useRef(null);
  const session = useRef({});
  const enabled = props.enabled !== false;
  const bottomOffset = props.bottomOffset ?? 0;
  const extra = props.extraKeyboardSpace ?? 0;
  const { kb, direct } = useKeyboardFrame(enabled, true, true);
  const field = useFocusedField();
  const open = enabled && kb.visible;
  const pad = open && !direct ? settledKeyboardHeight(kb) + bottomOffset + extra : 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) Keyboard._syncScroll(session.current, el, field, open ? kb : null, bottomOffset, props.disableScrollOnKeyboardHide);
  }, [open, kb, field, bottomOffset, props.disableScrollOnKeyboardHide]);
  plainStyle(props.style, 'KeyboardAwareScrollView');
  plainStyle(props.contentContainerStyle, 'KeyboardAwareScrollView');
  const outer = withDefaults(
    { display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, minHeight: 0, overflowY: 'auto' },
    props.style,
  );
  const inner = withDefaults(
    { display: 'flex', flexDirection: 'column', flexShrink: 0 },
    props.contentContainerStyle,
    pad > 0 && { paddingBottom: pad },
  );
  @if (WEB) {
    <div ref={scrollRef} data-bn-view="" class={props.class ?? props.className} data-testid={props.testID} style={outer}>
      <div data-bn-view="" class={props.contentContainerClass ?? props.contentContainerClassName} style={inner}>{props.children}</div>
    </div>
  } @else {
    <bake-scroll ref={scrollRef} class={props.class ?? props.className} data-testid={props.testID} style={outer}>
      <bake-container data-bake-ime={direct && enabled ? `6:${bottomOffset + extra}` : undefined} class={props.contentContainerClass ?? props.contentContainerClassName} style={inner}>{props.children}</bake-container>
    </bake-scroll>
  }
}

const BAR = {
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
  borderStyle: 'solid',
  borderTopColor: '#d4d4d8',
};
const ARROW = {
  width: 40,
  height: 36,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderWidth: 0,
  backgroundColor: 'transparent',
  fontSize: 20,
  color: '#0a64d6',
};
const CONTENT = { flexGrow: 1, flexShrink: 1, display: 'flex', flexDirection: 'row', alignItems: 'center', minWidth: 0 };
const DONE = {
  height: 36,
  paddingLeft: 12,
  paddingRight: 12,
  borderWidth: 0,
  backgroundColor: 'transparent',
  fontSize: 16,
  fontWeight: '600',
  color: '#0a64d6',
};

/** Keep focus in the input until the toolbar action transfers or dismisses it. */
function ToolbarButton(props) @{
  @if (WEB) {
    <button
      type="button"
      aria-label={props.label}
      data-testid={props.testID}
      disabled={props.disabled}
      style={props.style}
      onPointerDown={(e) => e.preventDefault()}
      onClick={props.onClick}
    >{props.children}</button>
  } @else {
    <bake-container
      role="button"
      aria-label={props.label}
      data-testid={props.testID}
      aria-disabled={props.disabled ? 'true' : 'false'}
      style={props.style}
      onPointerDown={(e) => e.preventDefault()}
      onClick={props.disabled ? undefined : props.onClick}
    >{props.children}</bake-container>
  }
}

function run(callback, action) {
  return (e) => {
    callback?.(e);
    if (!e?.defaultPrevented) action();
  };
}

/** A bar on top of the keyboard while it shows: previous / next field arrows, optional `content`
 *  and a Done button that hides the keyboard (see @bake-native/react's KeyboardToolbar). */
export function KeyboardToolbar(props) @{
  const enabled = props.enabled !== false;
  const { kb, direct } = useKeyboardFrame(enabled, true, true);
  const field = useFocusedField();
  const testID = props.testID ?? 'keyboard-toolbar';
  const opened = Number.isFinite(props.offset?.opened) ? props.offset.opened : 0;
  plainStyle(props.style, 'KeyboardToolbar');
  const barHeight = Number.isFinite(props.style?.height) && props.style.height >= 0 ? props.style.height : BAR.height;
  const lift = Math.max(0, kb.height - opened);
  const canPrev = field != null && KeyboardController.canFocus('prev');
  const canNext = field != null && KeyboardController.canFocus('next');
  const showArrows = props.showArrows !== false;
  @if (enabled && kb.visible) {
    <Box
      class={props.class ?? props.className}
      role="toolbar"
      aria-label="Keyboard toolbar"
      data-testid={testID}
      data-bake-ime={direct ? `5:${opened}:${barHeight}` : undefined}
      webRef={WEB ? Keyboard._webLift(-lift + barHeight * (1 - kb.progress)) : undefined}
      style={withDefaults(BAR, props.style)}
    >
      @if (showArrows) {
        <>
        <ToolbarButton
          label="Previous field"
          testID={testID + '-previous-field'}
          disabled={!canPrev}
          style={{ ...ARROW, opacity: canPrev ? 1 : 0.35 }}
          onClick={run(props.onPrevCallback, () => KeyboardController.setFocusTo('prev'))}
        >{'↑'}</ToolbarButton>
        <ToolbarButton
          label="Next field"
          testID={testID + '-next-field'}
          disabled={!canNext}
          style={{ ...ARROW, opacity: canNext ? 1 : 0.35 }}
          onClick={run(props.onNextCallback, () => KeyboardController.setFocusTo('next'))}
        >{'↓'}</ToolbarButton>
        </>
      }
      <Box style={CONTENT}>{props.content}</Box>
      <ToolbarButton label="Done" testID={testID + '-done'} style={DONE} onClick={run(props.onDoneCallback, () => KeyboardController.dismiss())}>
        {props.doneText ?? 'Done'}
      </ToolbarButton>
    </Box>
  }
}
