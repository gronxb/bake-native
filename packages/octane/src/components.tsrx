// Unified React Native-compatible components for `@bake-native/octane`.
// Exported directly from `@bake-native/octane`, matching `@bake-native/react` component for component.

import { useEffect, useRef, useState } from 'octane';
import { customViewBindings, spinWebElement, submitOnKey, viewRefCallback, webSpinnerStyle } from '@bake-native/core/host';
import { customViewTypeId, Dimensions, Keyboard } from '@bake-native/core';
import { Image, View } from './view.tsrx';
import {
  StyleSheet,
  mapAriaFlag,
  mapAriaHidden,
  mapRole,
  octaneStyle,
  wrapNativeLayoutHandler,
  wrapPressHandler,
} from './style.js';
import { useKeyboardState, useWebLayout } from './hooks.tsrx';

const WEB = import.meta.env.BAKE_TARGET === 'web';

const BUTTON_DEFAULTS = {
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  flexShrink: 0,
  alignContent: 'flex-start',
  position: 'relative',
  minHeight: 0,
  minWidth: 0,
  borderStyle: 'solid',
  borderWidth: 0,
  appearance: 'none',
  backgroundColor: 'transparent',
  borderRadius: 0,
  textAlign: 'start',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
};

const WEB_VIEW_DEFAULTS = {
  display: 'flex',
  flexDirection: 'column',
  boxSizing: 'border-box',
};

export function ImageBackground(props) @{
  <View
    ref={props.ref}
    class={props.class ?? props.className}
    style={props.style}
    nativeID={props.nativeID}
    testID={props.testID}
    accessibilityLabel={props.accessibilityLabel}
    accessibilityHint={props.accessibilityHint}
    accessibilityRole={props.accessibilityRole}
    accessibilityState={props.accessibilityState}
    aria-hidden={props['aria-hidden']}
    onLayout={props.onLayout}
  >
    <Image
      source={props.source}
      resizeMode={props.resizeMode ?? 'cover'}
      alt={props.alt}
      style={[StyleSheet.absoluteFillObject, props.imageStyle]}
    />
    {props.children}
  </View>
}

export function Pressable(props) @{
  const [pressed, setPressed] = useState(false);
  const elRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const longPressedRef = useRef(false);
  useEffect(
    () => () => {
      if (longPressTimerRef.current != null) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    },
    [],
  );
  if (WEB) useWebLayout(elRef, props.onLayout);
  const state = props.accessibilityState;
  const disabled = props.disabled ?? (state != null && typeof state === 'object' ? state.disabled : undefined);
  const isDisabled = disabled === true;
  const resolvedStyle = typeof props.style === 'function' ? props.style({ pressed }) : props.style;
  const resolvedChildren = typeof props.children === 'function' ? props.children({ pressed }) : props.children;
  const style = octaneStyle(resolvedStyle, BUTTON_DEFAULTS);
  const cls = props.class ?? props.className;
  const delayLongPress =
    typeof props.delayLongPress === 'number' && props.delayLongPress >= 0 ? props.delayLongPress : 500;
  const cancelLongPress = () => {
    if (longPressTimerRef.current != null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };
  const wrappedPress = wrapPressHandler(props.onPress, isDisabled);
  const onClick = wrappedPress || (!isDisabled && typeof props.onLongPress === 'function')
    ? (e) => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        wrappedPress?.(e);
      }
    : undefined;
  const onPointerDown = (e) => {
    cancelLongPress();
    longPressedRef.current = false;
    if (!isDisabled) setPressed(true);
    if (!isDisabled && typeof props.onLongPress === 'function') {
      const pressEv = {
        type: 'press',
        nativeEvent: {
          locationX: e?.offsetX,
          locationY: e?.offsetY,
          pageX: e?.pageX,
          pageY: e?.pageY,
          timestamp: e?.timeStamp ?? Date.now(),
        },
      };
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        longPressedRef.current = true;
        props.onLongPress?.(pressEv);
      }, delayLongPress);
    }
    if (!isDisabled && typeof props.onPressIn === 'function') props.onPressIn(e);
  };
  const onPointerUp = (e) => {
    cancelLongPress();
    setPressed(false);
    if (!isDisabled && typeof props.onPressOut === 'function') props.onPressOut(e);
  };
  const onPointerCancel = () => {
    cancelLongPress();
    setPressed(false);
  };
  <button
    ref={WEB ? elRef : undefined}
    type="button"
    class={cls}
    style={style}
    id={props.nativeID}
    data-testid={props.testID}
    disabled={typeof disabled === 'boolean' ? disabled : undefined}
    aria-disabled={typeof disabled === 'boolean' ? String(disabled) : mapAriaFlag(state, 'disabled')}
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={mapRole(props.accessibilityRole)}
    aria-busy={mapAriaFlag(state, 'busy')}
    aria-checked={mapAriaFlag(state, 'checked')}
    aria-expanded={mapAriaFlag(state, 'expanded')}
    aria-selected={mapAriaFlag(state, 'selected')}
    aria-current={props['aria-current']}
    onClick={onClick}
    onKeyDown={isDisabled ? undefined : props.onKeyDown}
    onPointerDown={onPointerDown}
    onPointerUp={onPointerUp}
    onPointerCancel={onPointerCancel}
    onPointerLeave={onPointerCancel}
    onParentLayout={WEB ? undefined : wrapNativeLayoutHandler(props.onLayout)}
  >{resolvedChildren}</button>
}

export function TouchableOpacity(props) @{
  const activeOpacity = props.activeOpacity ?? 0.2;
  const disabled = props.disabled === true;
  <Pressable
    class={props.class ?? props.className}
    nativeID={props.nativeID}
    testID={props.testID}
    accessibilityLabel={props.accessibilityLabel}
    accessibilityHint={props.accessibilityHint}
    accessibilityRole={props.accessibilityRole}
    accessibilityState={props.accessibilityState}
    disabled={props.disabled}
    onPress={disabled ? undefined : props.onPress}
    onLongPress={disabled ? undefined : props.onLongPress}
    delayLongPress={props.delayLongPress}
    onPressIn={props.onPressIn}
    onPressOut={props.onPressOut}
    onLayout={props.onLayout}
    style={({ pressed }) => [props.style, pressed && !disabled ? { opacity: activeOpacity } : null]}
  >{props.children}</Pressable>
}

export function TouchableHighlight(props) @{
  const underlayColor = props.underlayColor ?? '#e5e7eb';
  const disabled = props.disabled === true;
  <Pressable
    class={props.class ?? props.className}
    nativeID={props.nativeID}
    testID={props.testID}
    accessibilityLabel={props.accessibilityLabel}
    accessibilityHint={props.accessibilityHint}
    accessibilityRole={props.accessibilityRole}
    accessibilityState={props.accessibilityState}
    disabled={props.disabled}
    onPress={disabled ? undefined : props.onPress}
    onLongPress={disabled ? undefined : props.onLongPress}
    delayLongPress={props.delayLongPress}
    onPressIn={props.onPressIn}
    onPressOut={props.onPressOut}
    onLayout={props.onLayout}
    style={({ pressed }) => [props.style, pressed && !disabled ? { backgroundColor: underlayColor } : null]}
  >{props.children}</Pressable>
}

export function ScrollView(props) @{
  const elRef = useRef(null);
  if (WEB) useWebLayout(elRef, props.onLayout);
  const dir = props.horizontal ? 'row' : 'column';
  const scrollStyle = octaneStyle(
    [{ flexGrow: 1, flexShrink: 1, overflow: 'scroll', flexDirection: dir }, props.style],
    WEB ? WEB_VIEW_DEFAULTS : undefined,
  );
  const cls = props.class ?? props.className;
  const hasContentStyle = props.contentContainerStyle != null;
  @if (WEB) {
    <div
      ref={elRef}
      class={cls}
      style={scrollStyle}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      aria-hidden={mapAriaHidden(props['aria-hidden'])}
      onScroll={props.onScroll}
    >
      @if (hasContentStyle) {
        <View style={[{ flexDirection: dir }, props.contentContainerStyle]}>{props.children}</View>
      } @else {
        <>{props.children}</>
      }
    </div>
  } @else {
    <bake-scroll
      class={cls}
      style={scrollStyle}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      aria-hidden={mapAriaHidden(props['aria-hidden'])}
      onScroll={props.onScroll}
      onParentLayout={wrapNativeLayoutHandler(props.onLayout)}
    >
      @if (hasContentStyle) {
        <View style={[{ flexDirection: dir }, props.contentContainerStyle]}>{props.children}</View>
      } @else {
        <>{props.children}</>
      }
    </bake-scroll>
  }
}

export function TextInput(props) @{
  const editable = props.editable !== false;
  const multiline = props.multiline === true;
  const style = octaneStyle(props.style);
  const cls = props.class ?? props.className;
  const inputCls = cls ? `bake-textinput ${cls}` : 'bake-textinput';
  const onInput = typeof props.onChangeText === 'function' ? (e) => props.onChangeText(e?.target?.value ?? '') : undefined;
  const inputType = props.secureTextEntry ? 'password' : 'text';
  // As React's TextInput: onSubmitEditing gets { nativeEvent: { text } }. A native host sends
  // `submit` for the return key; the web submits on an Enter that does not end an IME word.
  const nativeSubmit = typeof props.onSubmitEditing === 'function'
    ? (e) => props.onSubmitEditing({ nativeEvent: { text: e?.target?.value ?? e?.nativeEvent?.text ?? '' } })
    : undefined;
  const webKeyDown = typeof props.onSubmitEditing === 'function'
    ? (e) => {
      props.onKeyDown?.(e);
      submitOnKey(e, (text) => props.onSubmitEditing({ nativeEvent: { text } }));
    }
    : props.onKeyDown;
  @if (multiline) {
    // Native targets have no read-only text field (support list: attribute-readOnly), so only the
    // web textarea takes readOnly; a native one carrying it would fail every build that has one.
    @if (WEB) {
      <textarea
        class={inputCls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        value={props.value}
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        disabled={!editable ? true : undefined}
        maxLength={props.maxLength}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.autoCorrect !== undefined ? (props.autoCorrect ? 'on' : 'off') : undefined}
        onInput={onInput}
        readOnly={props.readOnly ? true : undefined}
        autoFocus={props.autoFocus ? true : undefined}
        onKeyDown={props.onKeyDown}
        onChange={props.onChange}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
      />
    } @else {
      <textarea
        class={inputCls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        value={props.value}
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        disabled={!editable ? true : undefined}
        maxLength={props.maxLength}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.autoCorrect !== undefined ? (props.autoCorrect ? 'on' : 'off') : undefined}
        onInput={onInput}
        autoFocus={props.autoFocus ? true : undefined}
        onKeyDown={props.onKeyDown}
        onChange={props.onChange}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
      />
    }
  } @else if (WEB) {
    <input
      type={inputType}
      class={inputCls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      disabled={!editable ? true : undefined}
      maxLength={props.maxLength}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect !== undefined ? (props.autoCorrect ? 'on' : 'off') : undefined}
      readOnly={props.readOnly ? true : undefined}
      autoFocus={props.autoFocus ? true : undefined}
      onInput={onInput}
      onKeyDown={webKeyDown}
      onChange={props.onChange}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
    />
  } @else {
    <bake-textinput
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      disabled={!editable ? true : undefined}
      secureTextEntry={props.secureTextEntry ? true : undefined}
      keyboardType={props.keyboardType}
      returnKeyType={props.returnKeyType}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect}
      placeholderTextColor={props.placeholderTextColor}
      numberOfLines={props.numberOfLines}
      maxLength={props.maxLength}
      readOnly={props.readOnly ? true : undefined}
      autoFocus={props.autoFocus ? true : undefined}
      onInput={onInput}
      onChange={props.onChange}
      onKeyDown={props.onKeyDown}
      onSubmit={nativeSubmit}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
    />
  }
}

export function Switch(props) @{
  const value = Boolean(props.value);
  const disabled = props.disabled === true;
  const style = octaneStyle(props.style);
  const cls = props.class ?? props.className;
  const onChange =
    typeof props.onValueChange === 'function'
      ? (e) => props.onValueChange(Boolean(e?.target?.checked ?? !value))
      : undefined;
  @if (WEB) {
    <input
      type="checkbox"
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      checked={value}
      disabled={disabled ? true : undefined}
      onChange={onChange}
    />
  } @else {
    <bake-switch
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      value={value}
      checked={value}
      disabled={disabled ? true : undefined}
      onChange={onChange}
    />
  }
}

export function ActivityIndicator(props) @{
  const animating = props.animating !== false;
  const size = props.size ?? 'small';
  const dim = typeof size === 'number' ? size : size === 'large' ? 36 : 20;
  const color = props.color ?? '#6b7280';
  const style = octaneStyle([{ width: dim, height: dim, color }, props.style]);
  const cls = props.class ?? props.className;
  // The web has no spinner element: a ring in `color` that turns while it is shown.
  const ring = useRef(null);
  useEffect(() => (WEB && animating ? spinWebElement(ring.current) : undefined), [animating]);
  @if (animating) {
    @if (WEB) {
      <span
        ref={ring}
        class={cls}
        style={{ ...webSpinnerStyle(dim), ...style }}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        role="progressbar"
      />
    } @else {
      <bake-spinner
        class={cls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        role="progressbar"
      />
    }
  }
}

export function Modal(props) @{
  const visible = props.visible === true;
  const transparent = props.transparent === true;
  const prevVisibleRef = useRef(visible);
  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      props.onDismiss?.();
    }
    prevVisibleRef.current = visible;
  }, [visible]);
  const baseStyle = octaneStyle(
    [
      transparent ? { backgroundColor: 'transparent' } : { backgroundColor: '#ffffff' },
      props.style,
    ],
    WEB ? WEB_VIEW_DEFAULTS : undefined,
  );
  const style = {
    ...baseStyle,
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: WEB ? '100%' : '100vw',
    height: WEB ? '100%' : '100dvh',
    maxWidth: 'none',
    maxHeight: 'none',
    margin: 0,
    padding: 0,
    zIndex: baseStyle?.zIndex ?? 1000,
  };
  const cls = props.class ?? props.className;
  @if (visible) {
    @if (WEB) {
      <div
        class={cls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        aria-modal="true"
        onKeyDown={props.onKeyDown}
      >{props.children}</div>
    } @else {
      <bake-modal
        class={cls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        open={true}
        visible={true}
        onKeyDown={props.onKeyDown}
        onClose={props.onRequestClose}
      >{props.children}</bake-modal>
    }
  }
}

// As React's Chart: View's props (layout, accessibility, keys, onLayout, ref) plus points and lineColor.
const CHART_OWN = new Set(['points', 'lineColor', 'style', 'children']);
export function Chart(props) @{
  @if (WEB) {
    <View {...viewProps(props, CHART_OWN)} style={[WEB_VIEW_DEFAULTS, props.style]}>{props.children}</View>
  } @else {
    const a11y = props.accessibilityState;
    <bake-chart
      ref={props.ref == null ? undefined : viewRefCallback(props.ref)}
      class={props.class ?? props.className}
      style={octaneStyle(props.style)}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      aria-description={props.accessibilityHint}
      role={props.accessibilityRole === undefined ? undefined : mapRole(props.accessibilityRole)}
      aria-hidden={props['aria-hidden'] === undefined ? undefined : mapAriaHidden(props['aria-hidden'])}
      aria-busy={a11y === undefined ? undefined : mapAriaFlag(a11y, 'busy')}
      aria-disabled={a11y === undefined ? undefined : mapAriaFlag(a11y, 'disabled')}
      onKeyDown={props.onKeyDown}
      onParentLayout={props.onLayout === undefined ? undefined : wrapNativeLayoutHandler(props.onLayout)}
      points={props.points}
      lineColor={props.lineColor}
    >{props.children}</bake-chart>
  }
}

export function CustomView(props) @{
  const style = octaneStyle(props.style, WEB ? WEB_VIEW_DEFAULTS : undefined);
  const cls = props.class ?? props.className;
  @if (WEB) {
    <div class={cls} style={style} id={props.nativeID} data-testid={props.testID}>{props.children}</div>
  } @else {
    <bake-custom
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      customTypeId={props.customTypeId}
      customPayload={props.customPayload}
      onCustomEvent={props.onCustomEvent}
    >{props.children}</bake-custom>
  }
}

export function defineCustomView(spec) {
  if (!spec || typeof spec.name !== 'string' || !spec.name) {
    throw new Error('defineCustomView: spec.name must be a non-empty string');
  }
  const resolvedTypeId =
    typeof spec.typeId === 'number' && Number.isFinite(spec.typeId) ? spec.typeId : customViewTypeId(spec.name);
  const bindings = customViewBindings(spec);
  const DefinedCustomView = function DefinedCustomView(props) @{
    @if (WEB) {
      @if (typeof spec.renderWeb === 'function') {
        <>{spec.renderWeb(props, props.ref)}</>
      } @else {
        <CustomView
          style={props.style}
          class={props.class ?? props.className}
          nativeID={props.nativeID}
          testID={props.testID}
        >{props.children}</CustomView>
      }
    } @else {
      const { customPayload, onCustomEvent } = bindings(props);
      <CustomView
        style={props.style}
        class={props.class ?? props.className}
        nativeID={props.nativeID}
        testID={props.testID}
        customTypeId={resolvedTypeId}
        customPayload={customPayload}
        onCustomEvent={onCustomEvent}
      >{props.children}</CustomView>
    }
  };
  DefinedCustomView.customTypeId = resolvedTypeId;
  return DefinedCustomView;
}

function readBasePaddingBottom(style) {
  const flat = StyleSheet.flatten(style);
  if (!flat || typeof flat !== 'object') return 0;
  if (typeof flat.paddingBottom === 'number' && Number.isFinite(flat.paddingBottom)) return flat.paddingBottom;
  if (typeof flat.paddingVertical === 'number' && Number.isFinite(flat.paddingVertical)) return flat.paddingVertical;
  if (typeof flat.padding === 'number' && Number.isFinite(flat.padding)) return flat.padding;
  return 0;
}

// Every View prop a keyboard view does not consume itself goes on to its View, as in React.
const AVOIDING_OWN = new Set(['behavior', 'keyboardVerticalOffset', 'enabled', 'contentContainerStyle', 'style', 'children']);
const STICKY_OWN = new Set(['offset', 'enabled', 'style', 'children']);
function viewProps(props, own) {
  const rest = {};
  for (const key in props) if (!own.has(key)) rest[key] = props[key];
  return rest;
}

export function KeyboardAvoidingView(props) @{
  const enabled = props.enabled !== false;
  const behavior = props.behavior ?? 'padding';
  const offset =
    typeof props.keyboardVerticalOffset === 'number' && Number.isFinite(props.keyboardVerticalOffset)
      ? props.keyboardVerticalOffset
      : 0;
  const kb = useKeyboardState();
  useEffect(() => {
    if (!enabled) return;
    return Keyboard._acquireManualAvoidance();
  }, [enabled]);
  const pad = enabled ? Math.max(0, Math.round((kb.height - offset) * 100) / 100) : 0;
  @if (behavior === 'position') {
    const innerStyle = pad > 0
      ? [props.contentContainerStyle, { transform: `translateY(${-pad}px)` }]
      : props.contentContainerStyle;
    <View
      {...viewProps(props, AVOIDING_OWN)}
      style={props.style}
    >
      <View style={innerStyle}>{props.children}</View>
    </View>
  } @else {
    const nextH = pad > 0 && behavior === 'height'
      ? Math.max(0, Math.round((Dimensions.get('window').height - pad) * 100) / 100)
      : 0;
    const mergedStyle =
      pad > 0
        ? behavior === 'height'
          ? [props.style, { height: nextH, maxHeight: nextH }]
          : [props.style, { paddingBottom: readBasePaddingBottom(props.style) + pad }]
        : props.style;
    <View
      {...viewProps(props, AVOIDING_OWN)}
      style={mergedStyle}
    >
      {props.children}
    </View>
  }
}

export function KeyboardStickyView(props) @{
  const enabled = props.enabled !== false;
  const kb = useKeyboardState();
  useEffect(() => {
    if (!enabled) return;
    return Keyboard._acquireManualAvoidance();
  }, [enabled]);
  const closed = typeof props.offset?.closed === 'number' && Number.isFinite(props.offset.closed) ? props.offset.closed : 0;
  const opened = typeof props.offset?.opened === 'number' && Number.isFinite(props.offset.opened) ? props.offset.opened : 0;
  const translateY = enabled
    ? Math.round((-(kb.height - opened * kb.progress) + closed * (1 - kb.progress)) * 100) / 100
    : 0;
  const mergedStyle = translateY !== 0 ? [props.style, { transform: `translateY(${translateY}px)` }] : props.style;
  <View
    {...viewProps(props, STICKY_OWN)}
    style={mergedStyle}
  >
    {props.children}
  </View>
}
