import { createContext, createElement, useContext, useEffect, useRef, useState } from 'react';
import { imageFit, imageSource, safeAreaStyle, viewRefCallback } from '@bake-native/core/host';
import { checked } from './checked.js';
import { validatePrimitiveProp } from './primitives.contract.js';
import { nativeLayout, useHostLayout } from './layout-event.js';
import { hostStyle, styleKind } from './style.js';

// The View defaults (primitives.css), inline on the elements that have no class in that sheet:
// Pressable (a button) and Image.
const box = {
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
};
const button = {
  ...box,
  appearance: 'none',
  backgroundColor: 'transparent',
  borderRadius: 0,
  textAlign: 'start',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
};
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
const pressable = styleKind('Pressable', button);
const images = new Map();
function image(fit) {
  let kind = images.get(fit);
  if (!kind) images.set(fit, (kind = styleKind('Image', { ...box, display: 'block', objectFit: fit })));
  return kind;
}
const viewTag = native ? 'bake-container' : 'div';
const textTag = native ? 'bake-text' : 'span';
const imageTag = native ? 'bake-image' : 'img';
const roleNames = { header: 'heading', image: 'img', adjustable: 'slider' };
const ARIA_PASSTHROUGH = [
  'aria-label',
  'aria-describedby',
  'aria-description',
  'aria-disabled',
  'aria-checked',
  'aria-pressed',
  'aria-expanded',
  'aria-selected',
  'aria-current',
  'aria-busy',
  'aria-invalid',
  'aria-required',
  'aria-haspopup',
  'aria-live',
  'aria-modal',
  'aria-level',
  'aria-valuemin',
  'aria-valuemax',
  'aria-valuenow',
  'aria-valuetext',
];

export function applyA11yProps(host, props) {
  let value;
  if (typeof (value = props['aria-hidden']) === 'boolean' || value === 'true' || value === 'false')
    host['aria-hidden'] = String(value);
  if (props.accessibilityElementsHidden === true || props.importantForAccessibility === 'no-hide-descendants')
    host['aria-hidden'] = 'true';
  if (typeof (value = props.nativeID) === 'string') host.id = value;
  if (typeof (value = props.testID) === 'string') host['data-testid'] = value;
  if (typeof (value = props.accessibilityLabel) === 'string') host['aria-label'] = value;
  if (typeof (value = props.accessibilityHint) === 'string') host['aria-description'] = value;
  if (typeof (value = props.accessibilityRole) === 'string') host.role = roleNames[value] ?? value;
  else if (typeof (value = props.role) === 'string') host.role = roleNames[value] ?? value;
  if ((value = props.accessibilityState) != null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const flag = value[key];
      if (typeof flag === 'boolean' || flag === 'mixed') host['aria-' + key] = String(flag);
    }
  }
  if ((value = props.accessibilityValue) != null && typeof value === 'object') {
    if (typeof value.min === 'number') host['aria-valuemin'] = String(value.min);
    if (typeof value.max === 'number') host['aria-valuemax'] = String(value.max);
    if (typeof value.now === 'number') host['aria-valuenow'] = String(value.now);
    if (typeof value.text === 'string') host['aria-valuetext'] = value.text;
  }
  if (typeof (value = props.accessibilityLiveRegion) === 'string' && value !== 'none') {
    host['aria-live'] = value;
  }
  for (let i = 0; i < ARIA_PASSTHROUGH.length; i++) {
    const k = ARIA_PASSTHROUGH[i];
    const v = props[k];
    if (v !== undefined && v !== null) host[k] = typeof v === 'string' ? v : String(v);
  }
}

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
  applyA11yProps(host, props);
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
    applyA11yProps(host, props);
    if (props.onLayout != null) nativeLayout(host, props.onLayout);
    if (typeof props.onKeyDown === 'function') host.onKeyDown = props.onKeyDown;
    if (written) host.ref = viewRefCallback(ref);
    return host;
  }
  const ref = props.ref;
  const written = ref != null && isRef(ref);
  const host = attributes(written ? writtenView : view, props);
  if (props.onLayout != null) nativeLayout(host, props.onLayout);
  if (typeof props.onKeyDown === 'function') host.onKeyDown = props.onKeyDown;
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

function textHost(props) {
  // primitives.css tells a Text inside a Text apart with a selector.
  if (!checked) {
    const style = hostStyle(blockText, props.style);
    const children = props.children;
    const host = children !== undefined ? { style, children } : { style };
    let value;
    if ((value = props.className) !== undefined && typeof value === 'string') host.className = value;
    applyA11yProps(host, props);
    applyLineClamp(host, props.numberOfLines);
    if (typeof props.onPress === 'function') {
      const onPress = props.onPress;
      host.onClick = (event) => onPress(makePressEvent(event));
    }
    return host;
  }
  const host = attributes(blockText, props);
  applyLineClamp(host, props.numberOfLines);
  if (typeof props.onPress === 'function') {
    const onPress = props.onPress;
    host.onClick = (event) => onPress(makePressEvent(event));
  }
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
  const host = attributes(image(fit), props);
  host.src = src;
  const alt = props.alt ?? props.accessibilityLabel;
  host.alt = typeof alt === 'string' ? alt : '';
  if (typeof props.onLoad === 'function') host.onLoad = props.onLoad;
  if (typeof props.onError === 'function') host.onError = props.onError;
  return host;
}

// Without its layout observer, which is a hook on the web.
function pressableAttributes(props) {
  const host = attributes(pressable, props);
  host.type = 'button';
  const state = props.accessibilityState;
  const disabled = props.disabled ?? (state != null && typeof state === 'object' ? state.disabled : undefined);
  if (typeof disabled === 'boolean') {
    host.disabled = disabled;
    host['aria-disabled'] = String(disabled);
  }
  const onPress = props.onPress;
  if (disabled !== true && typeof onPress === 'function') {
    host.onClick = (event) => {
      const native = event?.nativeEvent ?? event;
      onPress({
        type: 'press',
        nativeEvent: {
          locationX: native?.offsetX,
          locationY: native?.offsetY,
          pageX: native?.pageX,
          pageY: native?.pageY,
          timestamp: native?.timeStamp,
        },
      });
    };
  }
  if (disabled !== true && typeof props.onPressIn === 'function') host.onPointerDown = props.onPressIn;
  if (disabled !== true && typeof props.onPressOut === 'function') host.onPointerUp = props.onPressOut;
  if (disabled !== true && typeof props.onKeyDown === 'function') host.onKeyDown = props.onKeyDown;
  if (props.children !== undefined) host.children = props.children;
  return host;
}

function pressableHost(props) {
  const host = pressableAttributes(props);
  if (props.onLayout != null) nativeLayout(host, props.onLayout);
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
  if (typeof props.onKeyDown === 'function') host.onKeyDown = props.onKeyDown;
  if (written) host.ref = hostRef(ref, host.ref);
  return host;
}

const isDirectBn = () => typeof globalThis.__bn !== 'undefined';

export const View = /* @__PURE__ */ primitive(
  function View(props) {
    if (native) return createElement(viewTag, viewHost(props));
    if (isDirectBn()) return createElement('bake-container', viewHost(props));
    return createElement(viewTag, useWebView(props), props.children);
  },
  viewHost,
  /* @__PURE__ */ asWritten(viewHost),
);

export const SafeAreaView = /* @__PURE__ */ primitive(function SafeAreaView(props) {
  if (native) return createElement(viewTag, safeAreaHost(props));
  if (isDirectBn()) {
    const { edges, ...viewProps } = props;
    const host = viewHost(viewProps);
    if (edges !== undefined) host.style = safeAreaStyle(host.style, edges);
    return createElement('SafeAreaView', host);
  }
  const { edges, ...viewProps } = props;
  const host = useWebView(viewProps);
  host.style = safeAreaStyle(host.style, edges);
  return createElement(viewTag, host, props.children);
}, safeAreaHost);

// Animated variants attach their writer to the same element, preserving inline
// text nesting and image sizing without exposing refs on the plain primitives.
function useTextElement(props, writer) {
  if (native || isDirectBn()) {
    const host = textHost(props);
    if (writer) host.ref = viewRefCallback(writer);
    return createElement('bake-text', host);
  }
  const nested = useContext(insideText);
  const host = attributes(nested ? inlineText : blockText, props, nested ? undefined : 'bake-text');
  if (writer) host.ref = viewRefCallback(writer);
  if (typeof props.onPress === 'function') {
    const onPress = props.onPress;
    host.onClick = (event) => onPress(makePressEvent(event));
  }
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
  return createElement(native || isDirectBn() ? 'bake-image' : imageTag, host);
}

export const Text = /* @__PURE__ */ primitive(
  function Text(props) {
    return useTextElement(props);
  },
  textHost,
  /* @__PURE__ */ asWritten(textHost),
);

export const Image = /* @__PURE__ */ primitive(function Image(props) {
  return createElement(native || isDirectBn() ? 'bake-image' : imageTag, imageHost(props));
}, imageHost);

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
  const direct = native || isDirectBn();
  const host = direct ? pressableHost(nextProps) : pressableAttributes(nextProps);
  const disabled = host.disabled === true;
  const origClick = host.onClick;
  const origDown = host.onPointerDown;
  const origUp = host.onPointerUp;
  const onLongPress = !disabled && typeof props.onLongPress === 'function' ? props.onLongPress : null;
  const delayLongPress =
    typeof props.delayLongPress === 'number' && props.delayLongPress >= 0 ? props.delayLongPress : 500;
  if (origClick || onLongPress) {
    host.onClick = (e) => {
      if (longPressFiredRef.current) {
        longPressFiredRef.current = false;
        return;
      }
      if (origClick) origClick(e);
    };
  }
  host.onPointerDown = (e) => {
    if (!disabled) setPressed(true);
    longPressFiredRef.current = false;
    clearLongPress();
    if (onLongPress) {
      const pressEv = makePressEvent(e);
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        longPressFiredRef.current = true;
        onLongPress(pressEv);
      }, delayLongPress);
    }
    if (origDown) origDown(e);
  };
  const cancelPointer = () => {
    setPressed(false);
    clearLongPress();
  };
  host.onPointerUp = (e) => {
    cancelPointer();
    if (origUp) origUp(e);
  };
  host.onPointerCancel = cancelPointer;
  host.onPointerLeave = cancelPointer;
  if (!direct) useHostLayout(host, props.onLayout);
  return createElement(isDirectBn() && !native ? 'Pressable' : 'button', host);
}

export const Pressable = /* @__PURE__ */ primitive(function Pressable(props) {
  if (
    typeof props.style === 'function' ||
    typeof props.children === 'function' ||
    typeof props.onLongPress === 'function'
  ) {
    return createElement(PressableDynamic, props);
  }
  if (native) return createElement('button', pressableHost(props));
  if (isDirectBn()) return createElement('Pressable', pressableHost(props));
  const host = pressableAttributes(props);
  useHostLayout(host, props.onLayout);
  return createElement('button', host);
}, pressableHost);
