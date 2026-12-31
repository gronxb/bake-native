// Unified React Native-compatible components for `@bake-native/octane`.
// Exported directly from `@bake-native/octane`, matching `@bake-native/react` component for component.

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'octane';
import { pressableChildren } from './pressable-children.js';
import {
  VIEW_UA_DECLARATIONS as WEB_VIEW_DEFAULTS,
  IMAGE_BACKGROUND_STYLE, overlayOptions, syncOverlay, customViewBindings,
  defineInnerButton,
  hasNoRole,
  hiddenAttribute,
  spinWebElement,
  startLongPress,
  beginsPress,
  holdWebPress,
  refreshProps,
  attachScrollMotion,
  scrollMotionProps,
  submitOnKey,
  viewRefCallback,
  webSpinnerStyle,
  writtenStyle,
  inSourceOrder,
  withPlaceholderColor,
} from '@bake-native/core/host';
import { customViewTypeId, Dimensions, Keyboard } from '@bake-native/core';
import {
  ariaHidden,
  extraHostAttrs,
  hideableAttrs,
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
  mapRole,
  octaneStyle,
  wrapNativeLayoutHandler,
  wrapPressHandler,
  withDefaults,
} from './style.js';
import { useKeyboardFrame, useWebLayout, useWebPressableDisplay, useWebRefresh } from './hooks.tsrx';

const WEB = import.meta.env.BAKE_TARGET === 'web';
const DEV_WEB = WEB && (typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__);

const InsideButton = WEB ? createContext(false) : undefined;

export function ImageBackground(props) @{
  const cls = props.class ?? props.className;
  const input = { ...props, class: cls ? 'bake-image-background ' + cls : 'bake-image-background' };
  <ForwardedView input={input} style={octaneStyle(props.style)}>
    <Image
      source={props.source}
      resizeMode={props.resizeMode ?? 'cover'}
      alt={props.alt}
      style={[IMAGE_BACKGROUND_STYLE, props.imageStyle]}
    />
    {props.children}
  </ForwardedView>
}

export function Pressable(props) @{
  const [pressed, setPressed] = useState(false);
  const elRef = useRef(null);
  const longPressRef = useRef(null);
  const cancelLongPress = () => {
    longPressRef.current?.();
    longPressRef.current = null;
  };
  // Web: drops the press this button follows, and what to call at its end.
  const dropRef = WEB ? useRef(null) : null;
  const pressOutRef = WEB ? useRef(null) : null;
  useEffect(() => () => {
    cancelLongPress();
    dropRef?.current?.();
  }, []);
  if (WEB) useLayoutEffect(() => {
    pressOutRef.current = props.onPressOut;
  });
  const state = props.accessibilityState;
  const disabled = props.disabled ?? (state != null && typeof state === 'object' ? state.disabled : undefined);
  const isDisabled = disabled === true;
  const resolvedStyle = typeof props.style === 'function' ? props.style({ pressed }) : props.style;
  const resolvedChildren = WEB
    ? pressableChildren(props.children, pressed)
    : typeof props.children === 'function' ? props.children({ pressed }) : props.children;
  const style = octaneStyle(resolvedStyle);
  const cls = props.class ?? props.className;
  if (DEV_WEB) useWebPressableDisplay(elRef, cls, style?.display);
  const host = hostAttributes(props, WEB ? undefined : NATIVE_BOX_EXPLICIT_ATTRS);
  // No button: `accessible={false}` or a written role none. The core's role.js says what that means.
  const noRole = hasNoRole(host.role);
  if (WEB) useWebLayout(elRef, props.onLayout, noRole);
  if (!WEB) {
    // A disabled one takes the press from a button around it, whatever its role.
    if (isDisabled) host['data-bake-button'] = 'disabled';
    else if (!noRole) host['data-bake-button'] = true;
    host.role ??= 'button';
  }
  if (typeof disabled === 'boolean') host['aria-disabled'] = String(disabled);
  if (isDisabled) {
    delete host.onClick;
    delete host.onKeyDown;
    delete host.onKeyUp;
  }
  const wrappedPress = wrapPressHandler(props.onPress, isDisabled);
  const onClick = host.onClick || wrappedPress || (!isDisabled && typeof props.onLongPress === 'function')
    ? (e) => {
        // The finger is gone, also where the pressed look stays a moment longer.
        cancelLongPress();
        host.onClick?.(e);
        wrappedPress?.(e);
      }
    : undefined;
  const begin = (e) => {
    cancelLongPress();
    if (isDisabled) return;
    setPressed(true);
    if (typeof props.onLongPress === 'function') {
      longPressRef.current = startLongPress(e, props.onLongPress, props.delayLongPress);
    }
  };
  const end = () => {
    cancelLongPress();
    setPressed(false);
  };
  // Also while disabled: a press that began before still ends.
  const pressOut = (e) => {
    end();
    props.onPressOut?.(e);
  };
  // Web: only these need the end of a press. `onPressOut` may come while pressed, so `onPressIn` is enough.
  const needsEnd =
    'onPressIn' in props ||
    'onPressOut' in props ||
    typeof props.onLongPress === 'function' ||
    typeof props.style === 'function' ||
    typeof props.children === 'function';
  const handlers = WEB
    ? {
        ...host,
        onClick,
        onPointerDown: (e) => {
          const own = !isDisabled && beginsPress(e);
          if (own && needsEnd) {
            begin(e);
            dropRef.current = holdWebPress(e, (event) => {
              end();
              pressOutRef.current?.(event);
            });
          }
          host.onPointerDown?.(e);
          if (own && typeof props.onPressIn === 'function') props.onPressIn(e);
        },
      }
    : {
        ...host,
        onClick,
        onPressIn: isDisabled ? undefined : (e) => {
          begin(e);
          props.onPressIn?.(e);
          // For the case that a List row leaves its slot while it is pressed.
          e.rowEnd = pressOut;
        },
        onPressOut: pressOut,
      };
  @if (WEB) {
    const ref = props.ref == null ? elRef : (node) => {
      elRef.current = node;
      return node == null ? undefined : viewRefCallback(props.ref)(node);
    };
    const webClass = cls ? 'bake-pressable ' + cls : 'bake-pressable';
    const webStyle = props.ref == null ? style : keepMark(writtenStyle(style), resolvedStyle);
    // HTML allows no <button> in a <button>, so one inside another is an element of our own (core's inner-button.js).
    // So is one with the role none, which a browser ignores on a <button>. That one is no keyboard stop.
    @if (useContext(InsideButton) || noRole) {
      defineInnerButton();
      <bakenative-button
        role="button"
        tabIndex={isDisabled || noRole ? undefined : 0}
        {...handlers}
        ref={ref}
        class={webClass}
        style={webStyle}
        disabled={isDisabled ? '' : undefined}
      >{resolvedChildren}</bakenative-button>
    } @else {
      <button
        {...handlers}
        ref={ref}
        type="button"
        class={webClass}
        style={webStyle}
        disabled={typeof disabled === 'boolean' ? disabled : undefined}
      >
        <InsideButton value={true} children={resolvedChildren} />
      </button>
    }
  } @else {
    <NativeBox input={props} handlers={handlers} style={style}>{resolvedChildren}</NativeBox>
  }
}

const TOUCHABLE_OWN = new Set([
  'activeOpacity',
  'underlayColor',
  'style',
  'children',
  'onPress',
  'onLongPress',
  'ref',
]);
export function TouchableOpacity(props) @{
  const activeOpacity = props.activeOpacity ?? 0.2;
  const disabled = props.disabled === true;
  <Pressable
    {...viewProps(props, TOUCHABLE_OWN)}
    onPress={disabled ? undefined : props.onPress}
    onLongPress={disabled ? undefined : props.onLongPress}
    style={({ pressed }) => [props.style, pressed && !disabled ? { opacity: activeOpacity } : null]}
  >{props.children}</Pressable>
}

export function TouchableHighlight(props) @{
  const underlayColor = props.underlayColor ?? '#e5e7eb';
  const disabled = props.disabled === true;
  <Pressable
    {...viewProps(props, TOUCHABLE_OWN)}
    onPress={disabled ? undefined : props.onPress}
    onLongPress={disabled ? undefined : props.onLongPress}
    style={({ pressed }) => [props.style, pressed && !disabled ? { backgroundColor: underlayColor } : null]}
  >{props.children}</Pressable>
}

export function ScrollView(props) @{
  const elRef = useRef(null);
  if (WEB) useWebLayout(elRef, props.onLayout);
  const dir = props.horizontal ? 'row' : 'column';
  const scrollStyle = octaneStyle([{ flexGrow: 1, overflow: 'scroll', flexDirection: dir }, props.style]);
  const cls = props.class ?? props.className;
  const hasContentStyle = props.contentContainerStyle != null;
  const refresh = WEB ? null : refreshProps(props);
  const motion = WEB ? null : scrollMotionProps(props);
  if (WEB) useWebRefresh(elRef, props);
  const current = useRef(props);
  const listen = Boolean(props.pagingEnabled || props.snapToInterval || props.onScrollBeginDrag ||
    props.onScrollEndDrag || props.onMomentumScrollEnd);
  useLayoutEffect(() => {
    current.current = props;
  });
  useLayoutEffect(() => {
    if (WEB && listen) return attachScrollMotion(elRef.current, () => current.current);
  }, [listen, props.horizontal]);
  @if (WEB) {
    <div
      ref={elRef}
      data-bn-view=""
      class={cls}
      style={scrollStyle}
      id={props.nativeID}
      data-testid={props.testID}
      aria-hidden={ariaHidden(props)}
      role={mapRole(props.accessibilityRole ?? props.role)}
      {...hideableAttrs(props, NATIVE_SCROLL_EXPLICIT_ATTRS)}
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
      aria-hidden={ariaHidden(props)}
      role={mapRole(props.accessibilityRole ?? props.role)}
      data-bake-attrs={hideableAttrs(props, NATIVE_SCROLL_EXPLICIT_ATTRS)}
      data-bake-refreshing={refresh['data-bake-refreshing']}
      onRefresh={refresh.onRefresh}
      data-bake-paging={motion['data-bake-paging']}
      data-bake-snap-interval={motion['data-bake-snap-interval']}
      data-bake-scroll-horizontal={motion['data-bake-scroll-horizontal']}
      data-bake-scroll-drag={motion['data-bake-scroll-drag']}
      onScroll={motion.onScroll}
      onScrollBeginDrag={motion.onScrollBeginDrag}
      onScrollEndDrag={motion.onScrollEndDrag}
      onMomentumScrollEnd={motion.onMomentumScrollEnd}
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
  const ownStyle = octaneStyle(props.style);
  const style = WEB ? keepMark(withPlaceholderColor(ownStyle, props.placeholderTextColor), props.style) : ownStyle;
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
      ref={props.ref}
      class={inputCls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      role={mapRole(props.accessibilityRole ?? props.role)}
      {...hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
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
      ref={props.ref}
      type={inputType}
      class={inputCls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      role={mapRole(props.accessibilityRole ?? props.role)}
      {...hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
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
      ref={props.ref}
      multiline={multiline}
      class={inputCls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      data-bake-attrs={hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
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
  const cls = props.class ?? props.className;
  const onChange =
    typeof props.onValueChange === 'function'
      ? (e) => props.onValueChange(Boolean(e?.target?.checked ?? !value))
      : undefined;
  @if (WEB) {
    <input
      type="checkbox"
      data-bake-switch=""
      name={props.name}
      value={props.formValue}
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      role={mapRole(props.accessibilityRole ?? props.role) ?? 'switch'}
      {...hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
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
      data-bake-attrs={hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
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
  // The web has no spinner element: a ring in `color` that turns while it is shown.
  const ring = useRef(null);
  useEffect(() => (WEB && animating ? spinWebElement(ring.current) : undefined), [animating]);
  @if (animating) {
    @if (WEB) {
      <span
        ref={ring}
        class={cls}
        style={withDefaults(webSpinnerStyle(dim, hiddenAttribute(props.hidden)), style)}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props['aria-label'] ?? props.accessibilityLabel}
        {...hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
        role="progressbar"
      />
    } @else {
      <bake-spinner
        class={cls}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        aria-label={props['aria-label'] ?? props.accessibilityLabel}
        data-bake-attrs={hideableAttrs(props, NATIVE_CONTROL_EXPLICIT_ATTRS)}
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
  const style = withDefaults({ margin: 0, padding: 0 }, baseStyle, {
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
    zIndex: baseStyle?.zIndex ?? 1000,
    ...(WEB
      ? { maxWidth: 'none', maxHeight: 'none', pointerEvents: options.passThrough ? 'none' : 'auto', overscrollBehavior: 'contain' }
      : {}),
  });
  const cls = props.class ?? props.className;
  @if (visible) {
    @if (WEB) {
      <div
        class={cls ? 'bake-modal ' + cls : 'bake-modal'}
        style={style}
        id={props.nativeID}
        data-testid={props.testID}
        role={mapRole(props.accessibilityRole ?? props.role)}
        {...extraHostAttrs(props, NATIVE_MODAL_EXPLICIT_ATTRS)}
        ref={layer}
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
        role={mapRole(props.accessibilityRole ?? props.role)}
        aria-modal={options.trapFocus ? 'true' : undefined}
        data-bake-pass={options.passThrough ? 'true' : undefined}
        data-bake-attrs={extraHostAttrs(props, NATIVE_MODAL_EXPLICIT_ATTRS)}
        tabindex="-1"
        data-bake-level={String(options.level)}
        data-bake-listen={props.onRequestClose ? 'true' : undefined}
        open={true}
        visible={true}
        onKeyDown={props.onKeyDown}
        onRequestClose={props.onRequestClose}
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
    <bake-chart
      ref={props.ref == null ? undefined : viewRefCallback(props.ref)}
      class={props.class ?? props.className}
      style={octaneStyle(props.style)}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props['aria-label'] ?? props.accessibilityLabel}
      aria-description={props['aria-description'] ?? props.accessibilityHint}
      role={mapRole(props.accessibilityRole ?? props.role)}
      aria-hidden={ariaHidden(props)}
      data-bake-attrs={extraHostAttrs(props, NATIVE_CHART_EXPLICIT_ATTRS)}
      onKeyDown={props.onKeyDown}
      onParentLayout={props.onLayout === undefined ? undefined : wrapNativeLayoutHandler(props.onLayout)}
      points={props.points}
      lineColor={props.lineColor}
    >{props.children}</bake-chart>
  }
}

/** An inline `display` of ours would show a hidden view. */
function webViewDefaults(hidden) {
  if (!hiddenAttribute(hidden)) return WEB_VIEW_DEFAULTS;
  const { display: _, ...rest } = WEB_VIEW_DEFAULTS;
  return rest;
}

export function CustomView(props) @{
  const style = octaneStyle(props.style, WEB ? webViewDefaults(props.hidden) : undefined);
  const cls = props.class ?? props.className;
  @if (WEB) {
    <div
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      role={mapRole(props.accessibilityRole ?? props.role)}
      {...hideableAttrs(props, NATIVE_CUSTOM_EXPLICIT_ATTRS)}
    >{props.children}</div>
  } @else {
    <bake-custom
      class={cls}
      style={style}
      id={props.nativeID}
      data-testid={props.testID}
      role={mapRole(props.accessibilityRole ?? props.role)}
      data-bake-attrs={hideableAttrs(props, NATIVE_CUSTOM_EXPLICIT_ATTRS)}
      customTypeId={props.customTypeId}
      customPayload={props.customPayload}
      points={props.points}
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
          {...hideableAttrs(props, NATIVE_CUSTOM_EXPLICIT_ATTRS)}
          accessibilityRole={props.accessibilityRole ?? props.role}
          style={props.style}
          class={props.class ?? props.className}
          nativeID={props.nativeID}
          testID={props.testID}
        >{props.children}</CustomView>
      }
    } @else {
      const { customPayload, onCustomEvent } = bindings(props);
      <CustomView
        {...hideableAttrs(props, NATIVE_CUSTOM_EXPLICIT_ATTRS)}
        accessibilityRole={props.accessibilityRole ?? props.role}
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
          : [props.style, { paddingBottom: readBasePaddingBottom(props.style) + pad }]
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
