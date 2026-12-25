import { useNativeHost } from './host-target.js';
import { createContext, createElement, useContext, useEffect, useRef, useState } from 'react';
import {
  checkWebPressableDisplay,
  imageFit,
  imageSource,
  mergeStyle,
  safeAreaStyle,
  viewRefCallback,
} from '@bake-native/core/host';
import { checked } from './checked.js';
import { applyA11yProps, applyHostProps } from './host-attributes.js';
import { validatePrimitiveProp } from './primitives.contract.js';
import { nativeLayout, useHostLayout } from './layout-event.js';
import { hostStyle, styleKind } from './style.js';

export { applyA11yProps };

const insideText = createContext(false);
const native = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ !== 'web';
// primitives.css carries the defaults of View and Text on every target, with no specificity (as a
// browser's defaults): a class that sets the same property wins. An element sends only its own
// style. On the web the sheet finds a View and a Text by their class (bake-view, bake-text).
const view = styleKind('View', undefined);
// A View with a ref is a stacking context on every target: what its ref writes moves and fades
// the whole subtree, descendants with a z-index included.
const writtenView = styleKind('View', { isolation: 'isolate' });
const blockText = styleKind('Text', undefined);
const inlineText = styleKind('Text', undefined);
const pressable = styleKind('Pressable', undefined);
const writtenPressable = styleKind('Pressable', { isolation: 'isolate' });
const images = new Map();
function image(fit) {
  let kind = images.get(fit);
  if (!kind) images.set(fit, (kind = styleKind('Image', fit ? { objectFit: fit } : undefined)));
  return kind;
}
const viewTag = native ? 'bake-container' : 'div';
const textTag = native ? 'bake-text' : 'span';
const imageTag = native ? 'bake-image' : 'img';

// The host element's props for a primitive's props. Where the adapter checks (checked.js), a prop
// the primitive does not have or a value of the wrong type throws first. Where it does not, only
// the props below are read, and a value of the wrong type is left out.
function attributes(kind, props, marker) {
  const host = { style: hostStyle(kind, props.style) };
  if (checked) {
    const keys = Object.keys(props);
    for (let i = 0; i < keys.length; i++) validatePrimitiveProp(kind.name, keys[i], props[keys[i]]);
  }
  let value;
  if (typeof (value = props.className) === 'string') host.className = marker ? marker + ' ' + value : value;
  else if (marker) host.className = marker;
  if (kind.name === 'Image') applyA11yProps(host, props);
  else applyHostProps(host, props);
  return host;
}

const isRef = (ref) => typeof ref === 'function' || (typeof ref === 'object' && ref !== null);

// One host ref per View ref and layout observer: React keeps a ref attached while it gets the
// same callback.
const hostRefs = new WeakMap();
function hostRef(ref, layout) {
  let host = hostRefs.get(ref);
  if (host === undefined || host.layout !== layout) {
    const attach = viewRefCallback(ref);
    host = {
      layout,
      attach:
        layout === undefined
          ? attach
          : (el) => {
              layout.current = el;
              const detach = attach(el);
              return () => {
                layout.current = null;
                detach();
              };
            },
    };
    hostRefs.set(ref, host);
  }
  return host.attach;
}

// --- native targets: a primitive is one host element and no hook.
//
// `bake build` puts that element in the place of a primitive written in JSX (compiler.ts
// hostCalls): `jsx(View, props)` becomes `jsx('bake-container', View.$$bakeHost(props))`, so a view
// costs React one fiber, as a `<div>` does. `$$bakeHost` gives the host element's props, children
// included. Any other use (`createElement(View, props)`, `const Box = View`) renders the component
// below, which calls the same function. `$$bakeAsWritten` is `$$bakeHost` for a view whose props
// need no conversion (asWritten below).

function viewHost(props) {
  if (!checked) {
    const ref = props.ref;
    const written = ref != null && isRef(ref);
    const style = hostStyle(written ? writtenView : view, props.style);
    const children = props.children;
    const host = children !== undefined ? { style, children } : { style };
    let value;
    if ((value = props.className) !== undefined && typeof value === 'string') host.className = value;
    applyHostProps(host, props);
    if (props.onLayout != null) nativeLayout(host, props.onLayout);
    if (written) host.ref = viewRefCallback(ref);
    return host;
  }
  const ref = props.ref;
  const written = ref != null && isRef(ref);
  const host = attributes(written ? writtenView : view, props);
  if (props.onLayout != null) nativeLayout(host, props.onLayout);
  if (written) host.ref = viewRefCallback(ref);
  if (props.children !== undefined) host.children = props.children;
  return host;
}

function safeAreaHost({ edges, ...props }) {
  const host = viewHost(props);
  host.style = safeAreaStyle(host.style, edges);
  return host;
}

function applyLineClamp(host, numberOfLines) {
  if (typeof numberOfLines === 'number' && Number.isInteger(numberOfLines) && numberOfLines >= 0) {
    host.numberOfLines = numberOfLines;
    if (numberOfLines > 0) {
      host.style = {
        ...(host.style || {}),
        overflow: 'hidden',
        display: '-webkit-box',
        WebkitLineClamp: numberOfLines,
        WebkitBoxOrient: 'vertical',
      };
    }
  }
}

function makePressEvent(event) {
  const nativeEv = event?.nativeEvent ?? event;
  return {
    type: 'press',
    nativeEvent: {
      locationX: nativeEv?.offsetX,
      locationY: nativeEv?.offsetY,
      pageX: nativeEv?.pageX,
      pageY: nativeEv?.pageY,
      timestamp: nativeEv?.timeStamp,
    },
  };
}

function compose(first, second) {
  if (!first) return second;
  if (!second) return first;
  return (event) => {
    first(event);
    second(event);
  };
}

// The native press events keep `end` for the case that a List row leaves its slot while it is pressed.
function keepsEnd(end, begin) {
  return (event) => {
    begin?.(event);
    event.rowEnd = end;
  };
}

function applyPress(host, onPress) {
  if (typeof onPress === 'function') {
    host.onClick = compose(host.onClick, (event) => onPress(makePressEvent(event)));
  }
}

function textHost(props) {
  // primitives.css tells a Text inside a Text apart with a selector.
  const ref = props.ref;
  const written = ref != null && isRef(ref);
  if (!checked) {
    const style = hostStyle(blockText, props.style);
    const children = props.children;
    const host = children !== undefined ? { style, children } : { style };
    let value;
    if ((value = props.className) !== undefined && typeof value === 'string') host.className = value;
    applyHostProps(host, props);
    applyLineClamp(host, props.numberOfLines);
    applyPress(host, props.onPress);
    if (written) host.ref = viewRefCallback(ref);
    return host;
  }
  const host = attributes(blockText, props);
  applyLineClamp(host, props.numberOfLines);
  applyPress(host, props.onPress);
  if (written) host.ref = viewRefCallback(ref);
  if (props.children !== undefined) host.children = props.children;
  return host;
}

function imageHost(props) {
  let fit, src;
  if (checked) {
    fit = imageFit(props.resizeMode);
    src = imageSource(props.source);
  } else {
    // Not checked: an unknown resizeMode is the default, a source that is not one is none.
    try {
      fit = imageFit(props.resizeMode);
    } catch {
      fit = imageFit(undefined);
    }
    try {
      src = imageSource(props.source);
    } catch {
      src = undefined;
    }
  }
  // The default fit belongs to the stylesheet so a class may override it.
  const host = attributes(image(props.resizeMode == null ? undefined : fit), props, native ? undefined : 'bake-image');
  host.src = src;
  const alt = props.alt ?? props.accessibilityLabel;
  host.alt = typeof alt === 'string' ? alt : '';
  if (typeof props.onLoad === 'function') host.onLoad = props.onLoad;
  if (typeof props.onError === 'function') host.onError = props.onError;
  return host;
}

// Without its layout observer, which is a hook on the web.
function pressableAttributes(props, direct = false, written = false) {
  const host = attributes(written ? writtenPressable : pressable, props, direct ? undefined : 'bake-pressable');
  if (direct) {
    host['data-bake-button'] = true;
    host.role ??= 'button';
    host.accessibilityRole = host.role;
  } else host.type = 'button';
  const state = props.accessibilityState;
  const disabled = props.disabled ?? (state != null && typeof state === 'object' ? state.disabled : undefined);
  if (typeof disabled === 'boolean') {
    host.disabled = disabled;
    host['aria-disabled'] = String(disabled);
  }
  if (disabled === true) {
    delete host.onClick;
    delete host.onKeyDown;
    delete host.onKeyUp;
  } else {
    applyPress(host, props.onPress);
    if (typeof props.onPressIn === 'function') {
      if (direct) host.onPressIn = props.onPressIn;
      else host.onPointerDown = compose(host.onPointerDown, props.onPressIn);
    }
    if (!direct && typeof props.onPressOut === 'function') {
      host.onPointerUp = compose(host.onPointerUp, props.onPressOut);
    }
  }
  // Also while disabled: a press that began before still ends.
  if (direct && typeof props.onPressOut === 'function') {
    host.onPressOut = props.onPressOut;
    if (disabled !== true) host.onPressIn = keepsEnd(props.onPressOut, host.onPressIn);
  }
  if (props.children !== undefined) host.children = props.children;
  return host;
}

function pressableHost(props) {
  const ref = props.ref;
  const written = ref != null && isRef(ref);
  const host = pressableAttributes(props, true, written);
  if (props.onLayout != null) nativeLayout(host, props.onLayout);
  if (written) host.ref = viewRefCallback(ref);
  return host;
}

// A `View` or a `Text` at a place the build read in full (host-calls.ts, readAsWritten): its props
// are `className`, `children` and a `style` written as an object of properties the host has under
// the same name with the same value. With a string or a number in each, the view's props are its
// host element's props, and React gets the object the JSX made, as it does for a `<div>`. With any
// other value the view takes the conversion, which leaves that value out.
function asWritten(host) {
  return function (props) {
    // Where the adapter checks, it checks every prop first.
    const converted = checked ? host(props) : undefined;
    const className = props.className;
    if (className === undefined || typeof className === 'string') {
      const style = props.style;
      let same = true;
      for (const name in style) {
        const type = typeof style[name];
        if (type !== 'number' && type !== 'string') {
          same = false;
          break;
        }
      }
      if (same) return props;
    }
    return converted ?? host(props);
  };
}

// A primitive with the functions `bake build` calls in its place on a native target. The calls
// below are marked pure: a bundle that uses a primitive nowhere drops it with its functions.
function primitive(component, host, written) {
  if (native) {
    component.$$bakeHost = host;
    if (written) component.$$bakeAsWritten = written;
  }
  return component;
}

function useWebView(props) {
  const ref = props.ref;
  const written = isRef(ref);
  const host = attributes(written ? writtenView : view, props, 'bake-view');
  useHostLayout(host, props.onLayout);
  if (written) host.ref = hostRef(ref, host.ref);
  return host;
}

export const View = /* @__PURE__ */ primitive(
  function View(props) {
    if (useNativeHost()) return createElement('bake-container', viewHost(props));
    return createElement(viewTag, useWebView(props), props.children);
  },
  viewHost,
  /* @__PURE__ */ asWritten(viewHost),
);

export const SafeAreaView = /* @__PURE__ */ primitive(function SafeAreaView(props) {
  if (useNativeHost()) return createElement('bake-container', safeAreaHost(props));
  const { edges, ...viewProps } = props;
  const host = useWebView(viewProps);
  // The shorthand of the app can stand in front of a side with an inset.
  host.style = mergeStyle(safeAreaStyle(host.style, edges));
  return createElement(viewTag, host, props.children);
}, safeAreaHost);

// Animated variants attach their writer to the same element, preserving inline
// text nesting and image sizing without exposing refs on the plain primitives.
function useTextElement(props, writer) {
  const ref = writer ?? props.ref;
  const written = ref != null && isRef(ref);
  if (useNativeHost()) {
    const host = textHost(props);
    if (writer) host.ref = viewRefCallback(writer);
    return createElement('bake-text', host);
  }
  const nested = useContext(insideText);
  const host = attributes(nested ? inlineText : blockText, props, nested ? undefined : 'bake-text');
  if (host.role == null && /^[1-6]$/.test(host['aria-level'])) host.role = 'heading';
  if (written) host.ref = viewRefCallback(ref);
  applyPress(host, props.onPress);
  if (typeof props.numberOfLines === 'number' && props.numberOfLines > 0) {
    host.style = {
      ...(host.style || {}),
      overflow: 'hidden',
      display: '-webkit-box',
      WebkitLineClamp: props.numberOfLines,
      WebkitBoxOrient: 'vertical',
    };
  }
  const child = props.children;
  return createElement(
    textTag,
    host,
    nested || typeof child === 'string' || typeof child === 'number'
      ? child
      : createElement(insideText.Provider, { value: true }, child),
  );
}

export function WritableText({ ref, ...props }) {
  return useTextElement(props, ref);
}

export function WritableImage({ ref, ...props }) {
  const host = imageHost(props);
  host.ref = viewRefCallback(ref);
  return createElement(useNativeHost() ? 'bake-image' : imageTag, host);
}

export const Text = /* @__PURE__ */ primitive(
  function Text(props) {
    return useTextElement(props);
  },
  textHost,
  /* @__PURE__ */ asWritten(textHost),
);

export const Image = /* @__PURE__ */ primitive(function Image(props) {
  return createElement(useNativeHost() ? 'bake-image' : imageTag, imageHost(props));
}, imageHost);

function useWebPressableDisplayCheck(host, className) {
  const ownRef = useRef(null);
  const elementRef = host.ref && typeof host.ref === 'object' ? host.ref : ownRef;
  const prevRef = host.ref;
  const classKey = typeof className === 'string' ? className : '';
  const styleDisplay = host.style?.display;
  useEffect(() => {
    if (typeof __BAKE_DEV__ !== 'undefined' && !__BAKE_DEV__) return;
    checkWebPressableDisplay(elementRef.current, classKey);
  }, [classKey, styleDisplay, elementRef]);
  if (prevRef == null) host.ref = elementRef;
  else if (typeof prevRef === 'function') {
    host.ref = (el) => {
      elementRef.current = el;
      return prevRef(el);
    };
  }
}

const webPressableCheck =
  (typeof __BAKE_TARGET__ === 'undefined' ? typeof window !== 'undefined' : __BAKE_TARGET__ === 'web') &&
  (typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__);

const usePressableDisplayCheck = webPressableCheck ? useWebPressableDisplayCheck : () => {};

function PressableDynamic(props) {
  const [pressed, setPressed] = useState(false);
  const longPressTimerRef = useRef(null);
  const longPressFiredRef = useRef(false);
  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };
  useEffect(() => clearLongPress, []);
  const resolvedStyle = typeof props.style === 'function' ? props.style({ pressed }) : props.style;
  const resolvedChildren = typeof props.children === 'function' ? props.children({ pressed }) : props.children;
  const nextProps = { ...props, style: resolvedStyle, children: resolvedChildren };
  const direct = useNativeHost();
  const ref = props.ref;
  const written = !direct && isRef(ref);
  const host = direct ? pressableHost(nextProps) : pressableAttributes(nextProps, false, written);
  const disabled = host.disabled === true;
  const origClick = host.onClick;
  const onLongPress = !disabled && typeof props.onLongPress === 'function' ? props.onLongPress : null;
  const delayLongPress =
    typeof props.delayLongPress === 'number' && props.delayLongPress >= 0 ? props.delayLongPress : 500;
  if (origClick || onLongPress) {
    host.onClick = (e) => {
      // The finger is gone, also where the pressed look stays a moment longer.
      clearLongPress();
      if (longPressFiredRef.current) {
        longPressFiredRef.current = false;
        return;
      }
      if (origClick) origClick(e);
    };
  }
  // `heldMs`: how long the finger was down before the press showed.
  const begin = (e, heldMs) => {
    if (!disabled) setPressed(true);
    longPressFiredRef.current = false;
    clearLongPress();
    if (onLongPress) {
      const pressEv = makePressEvent(e);
      longPressTimerRef.current = setTimeout(
        () => {
          longPressTimerRef.current = null;
          longPressFiredRef.current = true;
          onLongPress(pressEv);
        },
        Math.max(0, delayLongPress - heldMs),
      );
    }
  };
  const end = () => {
    setPressed(false);
    clearLongPress();
  };
  if (direct) {
    host.onPressOut = compose(end, host.onPressOut);
    if (!disabled) host.onPressIn = keepsEnd(host.onPressOut, compose((e) => begin(e, e.heldMs), host.onPressIn));
  } else {
    host.onPointerDown = compose((e) => begin(e, 0), host.onPointerDown);
    host.onPointerUp = compose(end, host.onPointerUp);
    host.onPointerCancel = compose(end, host.onPointerCancel);
    host.onPointerLeave = compose(end, host.onPointerLeave);
  }
  if (!direct) {
    useHostLayout(host, props.onLayout);
    usePressableDisplayCheck(host, props.className);
    if (written) host.ref = hostRef(ref, host.ref);
  }
  return createElement(direct ? 'bake-container' : 'button', host);
}

export const Pressable = /* @__PURE__ */ primitive(function Pressable(props) {
  if (
    typeof props.style === 'function' ||
    typeof props.children === 'function' ||
    typeof props.onLongPress === 'function'
  ) {
    return createElement(PressableDynamic, props);
  }
  if (useNativeHost()) return createElement('bake-container', pressableHost(props));
  const ref = props.ref;
  const written = isRef(ref);
  const host = pressableAttributes(props, false, written);
  useHostLayout(host, props.onLayout);
  usePressableDisplayCheck(host, props.className);
  if (written) host.ref = hostRef(ref, host.ref);
  return createElement('button', host);
}, pressableHost);
