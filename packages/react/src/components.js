// Unified React Native-style components and hooks for `@bake-native/react` (1:1 parity with
// `@bake-native/octane`). All components share `@bake-native/core/host` (`hostStyle`) and
// strict fail-closed prop validation (`primitives.contract.js`) across web and native targets.

import {
  createElement,
  forwardRef,
  useCallback,
  useLayoutEffect,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  IMAGE_BACKGROUND_STYLE,
  overlayOptions,
  syncOverlay,
  customViewBindings,
  refreshProps,
  attachScrollMotion,
  scrollMotionProps,
  scrollLeftAt,
  spinWebElement,
  submitOnKey,
  webSpinnerStyle,
  inSourceOrder,
  mergeStyle,
  withPlaceholderColor,
} from '@bake-native/core/host';
import { customViewTypeId, Dimensions, Keyboard } from '@bake-native/core';
import { checked } from './checked.js';
import { Image, Pressable, View, applyA11yProps } from './primitives.js';
import { applyHidden } from './host-attributes.js';
import { validatePrimitiveProp } from './primitives.contract.js';
import { useWebRefresh } from './web-refresh.js';
import { StyleSheet, hostStyle, styleKind } from './style.js';

import { useNativeHost } from './host-target.js';
import { useHostLayout } from './layout-event.js';

const scrollKind = styleKind('ScrollView', undefined);
const textInputKind = styleKind('Text', undefined);
const switchKind = styleKind('Switch', undefined);
const spinnerKind = styleKind('ActivityIndicator', undefined);
const modalKind = styleKind('Modal', undefined);
const customKind = styleKind('View', undefined);

function validateComponentProps(name, props) {
  if (!checked || !props) return;
  const keys = Object.keys(props);
  for (let i = 0; i < keys.length; i++) {
    validatePrimitiveProp(name, keys[i], props[keys[i]]);
  }
}

function buildHostProps(name, kind, props, ref, { marker, extraStyle } = {}) {
  const out = {};
  if (ref) out.ref = ref;
  const cls = typeof props.className === 'string' ? props.className : '';
  if (marker) {
    out.className = cls ? `${marker} ${cls}` : marker;
  } else if (cls) {
    out.className = cls;
  }
  applyA11yProps(out, props);
  const combined = extraStyle ? [extraStyle, props.style] : props.style;
  const resolved = hostStyle(kind, combined);
  if (resolved !== undefined) out.style = resolved;
  return out;
}

export const ImageBackground = forwardRef(function ImageBackground(props, ref) {
  validateComponentProps('ImageBackground', props);
  const { source, resizeMode = 'cover', imageStyle, alt, className, children, onLoad, onError, ...rest } = props;
  return createElement(
    View,
    {
      ...rest,
      ref,
      className: typeof className === 'string' ? `bake-image-background ${className}` : 'bake-image-background',
    },
    createElement(Image, {
      source,
      resizeMode,
      alt,
      onLoad,
      onError,
      style: [IMAGE_BACKGROUND_STYLE, imageStyle],
    }),
    children,
  );
});

// Only a View takes a ref (as Pressable): a ref here fails in checked builds, not silently dropped.
export function TouchableOpacity(props) {
  validateComponentProps('TouchableOpacity', props);
  const { activeOpacity = 0.2, style, disabled, onPress, children, ...rest } = props;
  return createElement(
    Pressable,
    {
      ...rest,
      disabled,
      onPress: disabled ? undefined : onPress,
      style: ({ pressed }) => [style, pressed && !disabled ? { opacity: activeOpacity } : null],
    },
    children,
  );
}

// Only a View takes a ref (as Pressable): a ref here fails in checked builds, not silently dropped.
export function TouchableHighlight(props) {
  validateComponentProps('TouchableHighlight', props);
  const { underlayColor = '#e5e7eb', style, disabled, onPress, children, ...rest } = props;
  return createElement(
    Pressable,
    {
      ...rest,
      disabled,
      onPress: disabled ? undefined : onPress,
      style: ({ pressed }) => [style, pressed && !disabled ? { backgroundColor: underlayColor } : null],
    },
    children,
  );
}

export const ScrollView = forwardRef(function ScrollView(props, ref) {
  validateComponentProps('ScrollView', props);
  const { contentContainerStyle, horizontal, children, onScroll } = props;
  const innerRef = useRef(null);
  const cancelMotion = useRef(null);
  useImperativeHandle(
    ref,
    () => ({
      scrollTo(options) {
        const node = innerRef.current;
        if (!node || typeof node.scrollTo !== 'function') return;
        const left = typeof options?.x === 'number' ? options.x : 0;
        const top = typeof options?.y === 'number' ? options.y : 0;
        const behavior = options?.animated === false ? 'auto' : 'smooth';
        cancelMotion.current?.();
        node.scrollTo({ left, top, behavior });
      },
      scrollToEnd(options) {
        const node = innerRef.current;
        if (!node || typeof node.scrollTo !== 'function') return;
        const behavior = options?.animated === false ? 'auto' : 'smooth';
        const left = horizontal ? scrollLeftAt(node, node.scrollWidth ?? 1e6) : 0;
        const top = horizontal ? 0 : (node.scrollHeight ?? 1e6);
        cancelMotion.current?.();
        node.scrollTo({ left, top, behavior });
      },
      getScrollableNode() {
        return innerRef.current;
      },
    }),
    [horizontal],
  );
  const isNative = useNativeHost();
  const tag = isNative ? 'bake-scroll' : 'div';
  const hostProps = buildHostProps('ScrollView', scrollKind, props, innerRef, {
    marker: !isNative && 'bake-view',
    extraStyle: { flexGrow: 1, overflow: 'scroll', flexDirection: horizontal ? 'row' : 'column' },
  });
  applyHidden(hostProps, props);
  useHostLayout(hostProps, props.onLayout);
  if (onScroll) hostProps.onScroll = onScroll;
  if (isNative) Object.assign(hostProps, refreshProps(props), scrollMotionProps(props));
  useWebRefresh(innerRef, props);
  const current = useRef(props);
  const listen = Boolean(
    props.pagingEnabled ||
    props.snapToInterval ||
    props.onScrollBeginDrag ||
    props.onScrollEndDrag ||
    props.onMomentumScrollEnd,
  );
  useLayoutEffect(() => {
    current.current = props;
  });
  useLayoutEffect(() => {
    if (!isNative && listen) return attachScrollMotion(innerRef.current, () => current.current, cancelMotion);
  }, [listen, props.horizontal, isNative]);
  if (contentContainerStyle) {
    return createElement(
      tag,
      hostProps,
      createElement(
        View,
        { style: [{ flexDirection: horizontal ? 'row' : 'column' }, contentContainerStyle] },
        children,
      ),
    );
  }
  return createElement(tag, hostProps, children);
});

export const TextInput = forwardRef(function TextInput(props, ref) {
  validateComponentProps('TextInput', props);
  const {
    editable = true,
    multiline = false,
    value,
    defaultValue,
    placeholder,
    placeholderTextColor,
    onChangeText,
    onChange,
    onFocus,
    onBlur,
    onKeyDown,
    onSubmitEditing,
    secureTextEntry,
    maxLength,
    size,
    keyboardType,
    returnKeyType,
    autoCapitalize,
    autoCorrect,
    numberOfLines,
    autoFocus,
    readOnly,
  } = props;
  const isNative = useNativeHost();
  const tag = isNative ? 'bake-textinput' : multiline ? 'textarea' : 'input';
  const hostProps = buildHostProps('TextInput', textInputKind, props, ref, { marker: 'bake-textinput' });
  applyHidden(hostProps, props);
  if (isNative) hostProps.multiline = multiline;
  if (value !== undefined) hostProps.value = value;
  if (defaultValue !== undefined) hostProps.defaultValue = defaultValue;
  if (placeholder !== undefined) hostProps.placeholder = placeholder;
  if (!editable) hostProps.disabled = true;
  if (readOnly) hostProps.readOnly = true;
  if (secureTextEntry && !multiline) hostProps.type = 'password';
  if (maxLength !== undefined) hostProps.maxLength = maxLength;
  if (size !== undefined && !multiline) hostProps.size = size;
  if (autoCapitalize !== undefined) hostProps.autoCapitalize = autoCapitalize;
  if (autoCorrect !== undefined) {
    hostProps.autoCorrect = isNative ? autoCorrect : autoCorrect ? 'on' : 'off';
  }
  if (autoFocus) hostProps.autoFocus = true;
  if (onFocus) hostProps.onFocus = onFocus;
  if (onBlur) hostProps.onBlur = onBlur;
  if (isNative) {
    if (placeholderTextColor !== undefined) hostProps.placeholderTextColor = placeholderTextColor;
    if (keyboardType !== undefined) hostProps.keyboardType = keyboardType;
    if (returnKeyType !== undefined) hostProps.returnKeyType = returnKeyType;
    if (numberOfLines !== undefined) hostProps.numberOfLines = numberOfLines;
    if (onChangeText) hostProps.onInput = (e) => onChangeText(e?.target?.value ?? e?.nativeEvent?.text ?? '');
    if (onChange) hostProps.onChange = onChange;
    if (onKeyDown) hostProps.onKeyDown = onKeyDown;
    if (onSubmitEditing) {
      hostProps.onSubmit = (e) =>
        onSubmitEditing({ nativeEvent: { text: e?.target?.value ?? e?.nativeEvent?.text ?? '' } });
    }
  } else {
    hostProps.style = withPlaceholderColor(hostProps.style, placeholderTextColor);
    // React DOM uses one change listener for both callbacks. The native reconciler
    // already runs onInput and then onChange for the same edit.
    hostProps.onChange = onChangeText
      ? (e) => {
          onChangeText(e.target.value);
          onChange?.(e);
        }
      : onChange;
    if (onKeyDown || onSubmitEditing) {
      hostProps.onKeyDown = (e) => {
        if (onKeyDown) onKeyDown(e);
        if (onSubmitEditing && !multiline) submitOnKey(e, (text) => onSubmitEditing({ nativeEvent: { text } }));
      };
    }
  }
  return createElement(tag, hostProps);
});

export const ActivityIndicator = forwardRef(function ActivityIndicator(props, ref) {
  validateComponentProps('ActivityIndicator', props);
  const { animating = true, size = 'small', color = '#6b7280' } = props;
  const native = useNativeHost();
  const dim = typeof size === 'number' ? size : size === 'large' ? 36 : 20;
  // The web has no spinner element: a ring in `color` that turns while it is mounted.
  const spinRef = useCallback(
    (el) => {
      const stop = spinWebElement(el);
      setRef(ref, el);
      return () => {
        stop();
        setRef(ref, null);
      };
    },
    [ref],
  );
  if (!animating) return null;
  const hostProps = buildHostProps('ActivityIndicator', spinnerKind, props, native ? ref : spinRef, {
    extraStyle: { width: dim, height: dim },
  });
  applyHidden(hostProps, props);
  hostProps.role = hostProps.role ?? 'progressbar';
  hostProps.style = native
    ? { ...hostProps.style, color }
    : { ...webSpinnerStyle(dim, hostProps.hidden), ...hostProps.style, color };
  return createElement(native ? 'bake-spinner' : 'span', hostProps);
});

function setRef(ref, value) {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

export const Switch = forwardRef(function Switch(props, ref) {
  validateComponentProps('Switch', props);
  const { value = false, onValueChange, disabled = false } = props;
  const isNative = useNativeHost();
  const tag = isNative ? 'bake-switch' : 'input';
  const hostProps = buildHostProps('Switch', switchKind, props, ref);
  applyHidden(hostProps, props);
  if (disabled) hostProps.disabled = true;
  if (isNative) {
    const checked = Boolean(value);
    hostProps.value = checked;
    hostProps.checked = checked;
    if (onValueChange) {
      hostProps.onChange = (e) => onValueChange(Boolean(e?.target?.checked ?? e?.nativeEvent?.checked ?? !checked));
    }
  } else {
    hostProps.type = 'checkbox';
    hostProps['data-bake-switch'] = '';
    hostProps.role = hostProps.role ?? 'switch';
    hostProps.checked = Boolean(value);
    if (onValueChange) hostProps.onChange = (e) => onValueChange(Boolean(e.target.checked));
    else hostProps.onChange = () => {};
  }
  return createElement(tag, hostProps);
});

// Only a View takes a ref: a ref on a Modal fails in checked builds.
export function Overlay(props) {
  return createElement(Modal, { transparent: true, passThrough: true, trapFocus: false, ...props });
}
export function Modal(props) {
  validateComponentProps('Modal', props);
  const { visible = false, onRequestClose, onDismiss, onKeyDown, children } = props;
  const prevVisibleRef = useRef(visible);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      onDismissRef.current?.();
    }
    prevVisibleRef.current = visible;
  }, [visible]);
  const isNative = useNativeHost();
  const ref = useRef(null);
  const options = overlayOptions(props);
  // React suppresses DOM events during layout cleanup. Restore focus after it resumes delivery.
  useEffect(() => {
    const el = ref.current;
    if (visible && el) return () => syncOverlay(el, null);
  }, [visible]);
  useLayoutEffect(() => {
    if (visible && ref.current) syncOverlay(ref.current, options);
  });
  if (!visible) return null;
  const tag = isNative ? 'bake-modal' : 'div';
  const hostProps = buildHostProps('Modal', modalKind, props, null, {
    marker: !isNative && 'bake-view bake-modal',
    extraStyle: [{ backgroundColor: options.color }],
  });
  // The app's margin and padding win over the reset, as on every other view.
  hostProps.style = mergeStyle({ margin: 0, padding: 0 }, hostProps.style, {
    ...(props.backdropColor != null ? { backgroundColor: options.color } : {}),
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: isNative ? '100vw' : '100%',
    height: isNative ? '100dvh' : '100%',
    zIndex: hostProps.style?.zIndex ?? 1000,
  });
  if (onKeyDown) hostProps.onKeyDown = onKeyDown;
  hostProps['aria-modal'] = options.trapFocus ? 'true' : undefined;
  hostProps.tabIndex = -1;
  hostProps['data-bake-pass'] = options.passThrough ? 'true' : undefined;
  if (!isNative) {
    hostProps.ref = ref;
    hostProps.style.maxWidth = 'none';
    hostProps.style.maxHeight = 'none';
    hostProps.style.pointerEvents = options.passThrough ? 'none' : 'auto';
    hostProps.style.overscrollBehavior = 'contain';
  } else {
    hostProps['data-bake-level'] = String(options.level);
    hostProps['data-bake-listen'] = onRequestClose ? 'true' : undefined;
    hostProps.visible = true;
    hostProps.open = true;
    if (onRequestClose) hostProps.onRequestClose = onRequestClose;
    if (props.onPressOutside) hostProps.onPressOutside = () => props.onPressOutside();
  }
  return createElement(tag, hostProps, children);
}

export const Chart = forwardRef(function Chart(props, ref) {
  const isNative = useNativeHost();
  const tag = isNative ? 'bake-chart' : 'div';
  const hostProps = buildHostProps('View', customKind, props, ref, { marker: !isNative && 'bake-view' });
  return createElement(tag, { ...props, ...hostProps });
});

export const CustomView = forwardRef(function CustomView(props, ref) {
  const isNative = useNativeHost();
  const tag = isNative ? 'bake-custom' : 'div';
  const hostProps = buildHostProps('View', customKind, props, ref, { marker: !isNative && 'bake-view' });
  applyHidden(hostProps, props);
  if (isNative) {
    return createElement(tag, { ...props, ...hostProps });
  }
  const { customTypeId: _t, customPayload: _p, onCustomEvent: _e, points: _pts, ...webRest } = props;
  return createElement(tag, { ...webRest, ...hostProps });
});

/**
 * Define a high-level, typed React component backed by a native `BakeNativeCustomView`
 * (`BakeNativeCustomViewRegistry.register(name:)`) and an optional web renderer.
 * Eliminates raw `customTypeId`, `customPayload`, `onCustomEvent`, and `BAKE_TARGET` boilerplate.
 */
export function defineCustomView(spec) {
  if (!spec || typeof spec.name !== 'string' || !spec.name) {
    throw new Error('defineCustomView: spec.name must be a non-empty string');
  }
  const resolvedTypeId =
    typeof spec.typeId === 'number' && Number.isFinite(spec.typeId) ? spec.typeId : customViewTypeId(spec.name);
  const bindings = customViewBindings(spec);
  const DefinedCustomView = forwardRef(function DefinedCustomView(props, ref) {
    const isNative = useNativeHost();
    if (!isNative && typeof spec.renderWeb === 'function') {
      return spec.renderWeb(props, ref);
    }
    const nextProps = {
      style: props.style,
      className: props.className ?? props.class,
      accessible: props.accessible,
      hidden: props.hidden,
      onLayout: props.onLayout,
      customTypeId: resolvedTypeId,
      ...bindings(props),
      ref,
    };
    applyA11yProps(nextProps, props);
    return createElement(CustomView, nextProps, props.children);
  });
  DefinedCustomView.displayName = spec.name;
  DefinedCustomView.customTypeId = resolvedTypeId;
  return DefinedCustomView;
}

export function useWindowDimensions() {
  const [dims, setDims] = useState(() => Dimensions.get('window'));
  useEffect(() => {
    const current = Dimensions.get('window');
    setDims((prev) =>
      prev.width === current.width &&
      prev.height === current.height &&
      prev.scale === current.scale &&
      prev.fontScale === current.fontScale
        ? prev
        : current,
    );
    const sub = Dimensions.addEventListener('change', ({ window: w }) => setDims(w));
    return () => sub.remove();
  }, []);
  return dims;
}

export function useKeyboardState() {
  return useKeyboardFrame(true, false);
}

// Explicit views bind to Doc. Scrollers and toolbars observe only mounting and settlement.
export function useKeyboardFrame(enabled, component, phases = false) {
  const direct = component && typeof globalThis.__bn?.bindKeyboard === 'function';
  const [kb, setKb] = useState(() => Keyboard.getState());
  useEffect(() => {
    if (!enabled || (direct && !phases)) return;
    const sync = () => setKb(Keyboard.getState());
    sync();
    const names = direct ? ['keyboardWillShow', 'keyboardWillHide', 'keyboardDidShow', 'keyboardDidHide'] : ['change'];
    const subs = names.map((name) => Keyboard.addListener(name, sync));
    return () => subs.forEach((sub) => sub.remove());
  }, [enabled, direct, phases]);
  return component ? { kb, direct } : kb;
}

function readBasePaddingBottom(style) {
  const flat = inSourceOrder(StyleSheet.flatten(style) ?? {});
  if (typeof flat.paddingBottom === 'number' && Number.isFinite(flat.paddingBottom)) return flat.paddingBottom;
  if (typeof flat.paddingVertical === 'number' && Number.isFinite(flat.paddingVertical)) return flat.paddingVertical;
  if (typeof flat.padding === 'number' && Number.isFinite(flat.padding)) return flat.padding;
  return 0;
}

export const KeyboardAvoidingView = forwardRef(function KeyboardAvoidingView(
  { behavior = 'padding', keyboardVerticalOffset = 0, enabled = true, contentContainerStyle, style, children, ...rest },
  ref,
) {
  const { kb, direct } = useKeyboardFrame(enabled, true);

  const offset =
    typeof keyboardVerticalOffset === 'number' && Number.isFinite(keyboardVerticalOffset) ? keyboardVerticalOffset : 0;
  const pad = enabled && !direct ? Math.max(0, Math.round((kb.height - offset) * 100) / 100) : 0;

  if (behavior === 'position') {
    return createElement(
      View,
      { ...rest, ref, style },
      createElement(
        View,
        {
          ref: Keyboard._webLift(-pad),
          style: contentContainerStyle,
          'data-bake-ime': enabled && direct ? `3:${offset}` : undefined,
        },
        children,
      ),
    );
  }

  let mergedStyle = style;
  if (pad > 0) {
    if (behavior === 'height') {
      const winH = Dimensions.get('window').height;
      const nextH = Math.max(0, Math.round((winH - pad) * 100) / 100);
      mergedStyle = [style, { height: nextH, maxHeight: nextH }];
    } else {
      mergedStyle = [style, { paddingBottom: readBasePaddingBottom(style) + pad }];
    }
  }
  return createElement(
    View,
    {
      ...rest,
      ref,
      style: mergedStyle,
      'data-bake-ime': enabled && direct ? `${behavior === 'height' ? 2 : 1}:${offset}` : undefined,
    },
    children,
  );
});

export const KeyboardStickyView = forwardRef(function KeyboardStickyView(
  { offset, enabled = true, style, children, ...rest },
  ref,
) {
  const { kb, direct } = useKeyboardFrame(enabled, true);

  const closed = typeof offset?.closed === 'number' && Number.isFinite(offset.closed) ? offset.closed : 0;
  const opened = typeof offset?.opened === 'number' && Number.isFinite(offset.opened) ? offset.opened : 0;
  const translateY =
    enabled && !direct ? Math.round((-(kb.height - opened * kb.progress) + closed * (1 - kb.progress)) * 100) / 100 : 0;
  return createElement(
    View,
    {
      ...rest,
      ref: Keyboard._webLift(translateY, ref),
      style,
      'data-bake-ime': enabled && direct ? `4:${opened}:${closed}` : undefined,
    },
    children,
  );
});
