// Unified React Native-compatible components for `@bake-native/octane`.
// Exported directly from `@bake-native/octane`, matching `@bake-native/react` component for component.

import { useEffect, useLayoutEffect, useRef, useState } from 'octane';
import { pressableChildren } from './pressable-children.js';
import {
  VIEW_UA_DECLARATIONS as WEB_VIEW_DEFAULTS,
  overlayOptions, syncOverlay, customViewBindings,
  spinWebElement,
  submitOnKey,
  viewRefCallback,
  webSpinnerStyle,
  writtenStyle,
  inSourceOrder,
} from '@bake-native/core/host';
import { customViewTypeId, Dimensions, Keyboard } from '@bake-native/core';
import {
  extraHostAttrs,
  hostAttributes,
  NATIVE_BOX_EXPLICIT_ATTRS,
  NATIVE_CHART_EXPLICIT_ATTRS,
  NATIVE_CONTROL_EXPLICIT_ATTRS,
  NATIVE_CUSTOM_EXPLICIT_ATTRS,
  NATIVE_MODAL_EXPLICIT_ATTRS,
  NATIVE_SCROLL_EXPLICIT_ATTRS,
} from './host-attributes.js';
import { ForwardedView, Image, NativeBox, View } from './view.tsrx';
import {
  StyleSheet,
  keepMark,
  mapAriaFlag,
  mapAriaHidden,
  mapRole,
  octaneStyle,
  wrapNativeLayoutHandler,
  wrapPressHandler,
  withDefaults,
} from './style.js';
import { currentStyle, isSignal, SIGNALS, mapStyle, mapStyleValues } from './style-binding.js';
import { useDomStyle, useKeyboardFrame, useWebLayout, useWebPressableDisplay } from './hooks.tsrx';

const WEB = import.meta.env.BAKE_TARGET === 'web';
const DEV_WEB = WEB && (typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__);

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
  const resolvedChildren = WEB
    ? pressableChildren(props.children, pressed)
    : typeof props.children === 'function' ? props.children({ pressed }) : props.children;
  const style = octaneStyle(resolvedStyle);
  const cls = props.class ?? props.className;
  const webStyle =
    !WEB || props.ref == null ? style : mapStyle(style, (value) => keepMark(writtenStyle(value), resolvedStyle), 'written');
  const webRef = props.ref == null ? elRef : (node) => {
    elRef.current = node;
    return node == null ? undefined : viewRefCallback(props.ref)(node);
  };
  const dom = WEB && SIGNALS && isSignal(webStyle) ? useDomStyle(webStyle, webRef) : null;
  if (DEV_WEB) useWebPressableDisplay(elRef, cls, currentStyle(style)?.display);
  const delayLongPress =
    typeof props.delayLongPress === 'number' && props.delayLongPress >= 0 ? props.delayLongPress : 500;
  const cancelLongPress = () => {
    if (longPressTimerRef.current != null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };
  const host = hostAttributes(props, WEB ? undefined : NATIVE_BOX_EXPLICIT_ATTRS);
  if (!WEB) host.role ??= 'button';
  if (typeof disabled === 'boolean') host['aria-disabled'] = String(disabled);
  if (isDisabled) {
    delete host.onClick;
    delete host.onKeyDown;
    delete host.onKeyUp;
  }
  const wrappedPress = wrapPressHandler(props.onPress, isDisabled);
  const onClick = host.onClick || wrappedPress || (!isDisabled && typeof props.onLongPress === 'function')
    ? (e) => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        host.onClick?.(e);
        wrappedPress?.(e);
      }
    : undefined;
  const onPointerDown = (e) => {
    cancelLongPress();
    longPressedRef.current = false;
    if (!isDisabled) setPressed(true);
    // A migrated host marks pointerdown only when it owns the deadline and activation.
    if (!isDisabled && typeof props.onLongPress === 'function' && (WEB || e?.__bakeCoreLongPress !== true)) {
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
    host.onPointerDown?.(e);
    if (!isDisabled && typeof props.onPressIn === 'function') props.onPressIn(e);
  };
  const onPointerUp = (e) => {
    cancelLongPress();
    setPressed(false);
    host.onPointerUp?.(e);
    if (!isDisabled && typeof props.onPressOut === 'function') props.onPressOut(e);
  };
  const cancelPointer = () => {
    cancelLongPress();
    setPressed(false);
  };
  const handlers = {
    ...host,
    onClick,
    onPointerDown,
    onPointerUp,
    onPointerCancel: (e) => {
      cancelPointer();
      host.onPointerCancel?.(e);
    },
    onPointerLeave: (e) => {
      cancelPointer();
      host.onPointerLeave?.(e);
    },
  };
  @if (WEB) {
    <button
      {...handlers}
      ref={dom === null ? webRef : dom.ref}
      type="button"
      class={cls ? 'bake-pressable ' + cls : 'bake-pressable'}
      style={dom === null ? webStyle : dom.style}
      disabled={typeof disabled === 'boolean' ? disabled : undefined}
    >{resolvedChildren}</button>
  } @else {
    <NativeBox input={props} handlers={handlers} style={style}>{resolvedChildren}</NativeBox>
  }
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
  const scrollStyle = octaneStyle([{ flexGrow: 1, overflow: 'scroll', flexDirection: dir }, props.style]);
  const dom = WEB && SIGNALS && isSignal(scrollStyle) ? useDomStyle(scrollStyle, elRef) : null;
  const cls = props.class ?? props.className;
  const hasContentStyle = props.contentContainerStyle != null;
  @if (WEB) {
    <div
      ref={dom === null ? elRef : dom.ref}
      data-bn-view=""
      class={cls}
      style={dom === null ? scrollStyle : dom.style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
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
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      aria-hidden={mapAriaHidden(props['aria-hidden'])}
      data-bake-attrs={extraHostAttrs(props, NATIVE_SCROLL_EXPLICIT_ATTRS)}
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
  const dom = WEB && SIGNALS && isSignal(style) ? useDomStyle(style) : null;
  const cls = props.class ?? props.className;
  const inputCls = cls ? `bake-textinput ${cls}` : 'bake-textinput';
  // Host change means commit. TextInput reports both callbacks on the same edit.
  const onInput = typeof props.onChangeText === 'function'
    ? (e) => {
      props.onChangeText(e.target.value);
      props.onChange?.(e);
    }
    : props.onChange;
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
  @if (WEB && multiline) {
    <textarea
      ref={dom?.ref}
      class={inputCls}
      style={dom === null ? style : dom.style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      role={mapRole(props.accessibilityRole ?? props.role)}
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
      onFocus={props.onFocus}
      onBlur={props.onBlur}
    />
  } @else if (WEB) {
    <input
      ref={dom?.ref}
      type={inputType}
      class={inputCls}
      style={dom === null ? style : dom.style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      role={mapRole(props.accessibilityRole ?? props.role)}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      disabled={!editable ? true : undefined}
      maxLength={props.maxLength}
      size={props.size}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect !== undefined ? (props.autoCorrect ? 'on' : 'off') : undefined}
      readOnly={props.readOnly ? true : undefined}
      autoFocus={props.autoFocus ? true : undefined}
      onInput={onInput}
      onKeyDown={webKeyDown}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
    />
  } @else {
    <bake-textinput
      multiline={multiline}
      class={inputCls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      data-bake-attrs={extraHostAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
      role={mapRole(props.accessibilityRole ?? props.role)}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      disabled={!editable ? true : undefined}
      secureTextEntry={!multiline && props.secureTextEntry ? true : undefined}
      keyboardType={props.keyboardType}
      returnKeyType={props.returnKeyType}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect}
      placeholderTextColor={props.placeholderTextColor}
      numberOfLines={props.numberOfLines}
      maxLength={props.maxLength}
      size={multiline ? undefined : props.size}
      readOnly={props.readOnly ? true : undefined}
      autoFocus={props.autoFocus ? true : undefined}
      onInput={onInput}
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
  const dom = WEB && SIGNALS && isSignal(style) ? useDomStyle(style) : null;
  const cls = props.class ?? props.className;
  const onChange =
    typeof props.onValueChange === 'function'
      ? (e) => props.onValueChange(Boolean(e?.target?.checked ?? !value))
      : undefined;
  @if (WEB) {
    <input
      ref={dom?.ref}
      type={(props.accessibilityRole ?? props.role) === 'radio' ? 'radio' : 'checkbox'}
      name={props.name}
      value={props.formValue}
      class={cls}
      style={dom === null ? style : dom.style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      role={mapRole(props.accessibilityRole ?? props.role) ?? 'switch'}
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
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      data-bake-attrs={extraHostAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
      role={mapRole(props.accessibilityRole ?? props.role)}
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
  const ringStyle = WEB ? mapStyle(style, (value) => withDefaults(webSpinnerStyle(dim), value)) : undefined;
  // The web has no spinner element: a ring in `color` that turns while it is shown.
  const ring = useRef(null);
  const dom = WEB && SIGNALS && isSignal(ringStyle) ? useDomStyle(ringStyle, ring) : null;
  useEffect(() => (WEB && animating ? spinWebElement(ring.current) : undefined), [animating]);
  @if (animating) {
    @if (WEB) {
      <span
        ref={dom === null ? ring : dom.ref}
        class={cls}
        style={dom === null ? ringStyle : dom.style}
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
        aria-label={props['aria-label'] ?? props.accessibilityLabel}
        data-bake-attrs={extraHostAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
        role="progressbar"
      />
    }
  }
}

export function Overlay(props) @{
  <Modal transparent={true} passThrough={true} trapFocus={false} {...props}>{props.children}</Modal>
}
export function Modal(props) @{
  const visible = props.visible === true;
  const options = overlayOptions(props);
  const layer = useRef(null);
  // Install the web focus scope and backdrop listeners before the first visible frame.
  useLayoutEffect(() => {
    const el = layer.current;
    if (WEB && visible && el) return () => syncOverlay(el, null);
  }, [visible]);
  useLayoutEffect(() => {
    if (WEB && visible) syncOverlay(layer.current, options);
  }, [visible, options]);
  const prevVisibleRef = useRef(visible);
  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      props.onDismiss?.();
    }
    prevVisibleRef.current = visible;
  }, [visible]);
  const baseStyle = octaneStyle(
    [{ backgroundColor: options.color }, props.style],
    WEB ? WEB_VIEW_DEFAULTS : undefined,
  );
  // The app's margin and padding win over the reset, as on every other view.
  const style = mapStyle(baseStyle, (value) => withDefaults({ margin: 0, padding: 0 }, value, {
    ...(props.backdropColor != null ? { backgroundColor: options.color } : {}),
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
    zIndex: value?.zIndex ?? 1000,
    ...(WEB
      ? { maxWidth: 'none', maxHeight: 'none', pointerEvents: options.passThrough ? 'none' : 'auto', overscrollBehavior: 'contain' }
      : {}),
  }));
  const dom = WEB && SIGNALS && isSignal(style) ? useDomStyle(style, layer) : null;
  const cls = props.class ?? props.className;
  @if (visible) {
    @if (WEB) {
      <div
        class={cls ? 'bake-modal ' + cls : 'bake-modal'}
        style={dom === null ? style : dom.style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        ref={dom === null ? layer : dom.ref}
        tabIndex={-1}
        data-bake-pass={options.passThrough ? 'true' : undefined}
        aria-modal={options.trapFocus ? 'true' : undefined}
        onKeyDown={props.onKeyDown}
      >{props.children}</div>
    } @else {
      <bake-modal
        class={cls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props['aria-label'] ?? props.accessibilityLabel}
        aria-modal={options.trapFocus ? 'true' : undefined}
        data-bake-pass={options.passThrough ? 'true' : undefined}
        data-bake-attrs={extraHostAttrs(props, NATIVE_MODAL_EXPLICIT_ATTRS)}
        tabindex="-1"
        data-bake-level={String(options.level)}
        data-bake-listen={props.onRequestClose ? 'true' : undefined}
        open={true}
        visible={true}
        onKeyDown={props.onKeyDown}
        onClose={props.onRequestClose}
        onPressOutside={props.onPressOutside ? () => props.onPressOutside() : undefined}
      >
        {props.children}
      </bake-modal>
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
      data-bake-attrs={extraHostAttrs(props, NATIVE_CHART_EXPLICIT_ATTRS)}
      onKeyDown={props.onKeyDown}
      onParentLayout={props.onLayout === undefined ? undefined : wrapNativeLayoutHandler(props.onLayout)}
      points={props.points}
      lineColor={props.lineColor}
    >{props.children}</bake-chart>
  }
}

export function CustomView(props) @{
  const style = octaneStyle(props.style, WEB ? WEB_VIEW_DEFAULTS : undefined);
  const dom = WEB && SIGNALS && isSignal(style) ? useDomStyle(style) : null;
  const cls = props.class ?? props.className;
  @if (WEB) {
    <div ref={dom?.ref} class={cls} style={dom === null ? style : dom.style} id={props.nativeID} data-testid={props.testID}>{props.children}</div>
  } @else {
    <bake-custom
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      data-bake-attrs={extraHostAttrs(props, NATIVE_CUSTOM_EXPLICIT_ATTRS)}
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
  const flat = inSourceOrder(StyleSheet.flatten(style) ?? {});
  if (typeof flat.paddingBottom === 'number' && Number.isFinite(flat.paddingBottom)) return flat.paddingBottom;
  if (typeof flat.paddingVertical === 'number' && Number.isFinite(flat.paddingVertical)) return flat.paddingVertical;
  if (typeof flat.padding === 'number' && Number.isFinite(flat.padding)) return flat.padding;
  return 0;
}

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
  const { kb, direct } = useKeyboardFrame(enabled, true);
  const pad = enabled && !direct ? Math.max(0, Math.round((kb.height - offset) * 100) / 100) : 0;
  @if (behavior === 'position') {
    <ForwardedView input={props} style={octaneStyle(props.style)}>
      <View data-bake-ime={enabled && direct ? `3:${offset}` : undefined} ref={Keyboard._webLift(-pad)} style={props.contentContainerStyle}>{props.children}</View>
    </ForwardedView>
  } @else {
    const nextH = pad > 0 && behavior === 'height'
      ? Math.max(0, Math.round((Dimensions.get('window').height - pad) * 100) / 100)
      : 0;
    const mergedStyle =
      pad > 0
        ? behavior === 'height'
          ? [props.style, { height: nextH, maxHeight: nextH }]
          : mapStyleValues(props.style, (value) => [value, { paddingBottom: readBasePaddingBottom(value) + pad }])
        : props.style;
    <ForwardedView input={{ ...props, 'data-bake-ime': enabled && direct ? `${behavior === 'height' ? 2 : 1}:${offset}` : undefined }} style={octaneStyle(mergedStyle)}>
      {props.children}
    </ForwardedView>
  }
}

export function KeyboardStickyView(props) @{
  const enabled = props.enabled !== false;
  const { kb, direct } = useKeyboardFrame(enabled, true);
  const closed = typeof props.offset?.closed === 'number' && Number.isFinite(props.offset.closed) ? props.offset.closed : 0;
  const opened = typeof props.offset?.opened === 'number' && Number.isFinite(props.offset.opened) ? props.offset.opened : 0;
  const translateY = enabled && !direct
    ? Math.round((-(kb.height - opened * kb.progress) + closed * (1 - kb.progress)) * 100) / 100
    : 0;
  const input = { ...props, ref: Keyboard._webLift(translateY, props.ref), 'data-bake-ime': enabled && direct ? `4:${opened}:${closed}` : undefined };
  <ForwardedView input={input} style={octaneStyle(props.style)}>
    {props.children}
  </ForwardedView>
}
