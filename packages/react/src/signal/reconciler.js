// BakeNative React reconciler host config (direct __bn.* NativeState handles, zero BakeBuffer).
// Targets react@19.3.1 + react-reconciler@0.34.0.

import React from 'react';
import Reconciler from 'react-reconciler';
import {
  ConcurrentRoot,
  ContinuousEventPriority,
  DefaultEventPriority,
  DiscreteEventPriority,
  NoEventPriority,
} from 'react-reconciler/constants.js';
import {
  HANDLER_ANIMATION,
  HANDLER_BLUR,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_LAYOUT,
  HANDLER_LOAD,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_SUBMIT,
  HANDLER_TRANSITION,
  STYLE_KEY,
  TAG_ID,
  TEXT_TAG_SET,
  UNIT_POINT,
  UNIT_UNSET,
  composeBakeTransformMatrix,
  encodeExtraInlineCss,
  encodePropsStyles,
  parseDim,
  resolveTag,
} from '@bake-native/core/host';

const NO_CONTEXT = Object.freeze({});
const HostTransitionContext = React.createContext(null);

const PASSTHROUGH_ATTRS = [
  'id',
  'role',
  'tabIndex',
  'type',
  'value',
  'defaultValue',
  'placeholder',
  'rows',
  'disabled',
  'checked',
  'readOnly',
  'maxLength',
  'secureTextEntry',
  'keyboardType',
  'returnKeyType',
  'inputMode',
  'inputmode',
  'enterKeyHint',
  'enterkeyhint',
  'autoComplete',
  'autocomplete',
  'autoCapitalize',
  'autocapitalize',
  'autoCorrect',
  'autocorrect',
  'spellCheck',
  'spellcheck',
  'accessibilityRole',
  'accessibilityLabel',
  'accessibilityHint',
  'testID',
  'data-testid',
  'aria-label',
  'aria-hidden',
  'aria-disabled',
  'aria-checked',
  'aria-expanded',
  'aria-selected',
  'href',
  'name',
  'min',
  'max',
  'step',
  'popover',
  'open',
  'cmdk-root',
  'cmdk-input',
  'cmdk-list',
  'cmdk-list-sizer',
  'cmdk-empty',
  'cmdk-group',
  'cmdk-group-heading',
  'cmdk-group-items',
  'cmdk-item',
  'cmdk-separator',
  'cmdk-loading',
  'cmdk-dialog',
  'cmdk-overlay',
  'cmdk-label',
];

const PASSTHROUGH_ATTR_SET = new Set(PASSTHROUGH_ATTRS);

const BUBBLING_EVENTS = new Set([
  'press',
  'click',
  'input',
  'beforeinput',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'change',
  'focus',
  'blur',
  'keydown',
  'keyup',
  'submit',
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
]);

function isFlatTextChildren(children) {
  if (children === null || children === undefined || typeof children === 'boolean') return true;
  if (typeof children === 'string' || typeof children === 'number') return true;
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      if (!isFlatTextChildren(children[i])) return false;
    }
    return true;
  }
  return false;
}

function extractTextContent(children) {
  if (children === null || children === undefined || typeof children === 'boolean') return '';
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) {
    let out = '';
    for (let i = 0; i < children.length; i++) out += extractTextContent(children[i]);
    return out;
  }
  return '';
}

const REF_EVENT_MASK = {
  click: HANDLER_PRESS,
  press: HANDLER_PRESS,
  scroll: HANDLER_SCROLL,
  input: HANDLER_INPUT,
  beforeinput: HANDLER_INPUT | HANDLER_KEY,
  compositionstart: HANDLER_INPUT | HANDLER_KEY,
  compositionupdate: HANDLER_INPUT | HANDLER_KEY,
  compositionend: HANDLER_INPUT | HANDLER_KEY,
  change: HANDLER_CHANGE,
  focus: HANDLER_FOCUS,
  blur: HANDLER_BLUR | HANDLER_FOCUS,
  keydown: HANDLER_KEY,
  keyup: HANDLER_KEY,
  pointerdown: HANDLER_POINTER,
  pointermove: HANDLER_POINTER,
  pointerup: HANDLER_POINTER,
  pointercancel: HANDLER_POINTER,
  submit: HANDLER_SUBMIT,
  load: HANDLER_LOAD,
  error: HANDLER_LOAD,
  animationend: HANDLER_ANIMATION,
  transitionend: HANDLER_TRANSITION,
  toggle: HANDLER_DISMISS,
  close: HANDLER_DISMISS,
  cancel: HANDLER_DISMISS,
};

function computeRefListenerMask(meta) {
  let mask = 0;
  if (meta?.refListeners) {
    for (const key of meta.refListeners.keys()) {
      const base = key.endsWith('capture') ? key.slice(0, -7) : key;
      mask |= REF_EVENT_MASK[base] || 0;
    }
  }
  return mask;
}

function computeHandlerMask(props) {
  let mask = 0;
  if (typeof props.onPress === 'function' || typeof props.onClick === 'function') mask |= HANDLER_PRESS;
  if (
    typeof props.onScroll === 'function' ||
    typeof props.onBind === 'function' ||
    typeof props.onUnbind === 'function'
  ) {
    mask |= HANDLER_SCROLL;
  }
  const isCheckLike = props.type === 'checkbox' || props.type === 'radio';
  if (
    typeof props.onInput === 'function' ||
    typeof props.onInputCapture === 'function' ||
    typeof props.onChangeText === 'function' ||
    (!isCheckLike && typeof props.onChange === 'function')
  ) {
    mask |= HANDLER_INPUT;
  }
  if (
    typeof props.onBeforeInput === 'function' ||
    typeof props.onBeforeInputCapture === 'function' ||
    typeof props.onCompositionStart === 'function' ||
    typeof props.onCompositionStartCapture === 'function' ||
    typeof props.onCompositionUpdate === 'function' ||
    typeof props.onCompositionUpdateCapture === 'function' ||
    typeof props.onCompositionEnd === 'function' ||
    typeof props.onCompositionEndCapture === 'function'
  ) {
    mask |= HANDLER_INPUT | HANDLER_KEY;
  }
  if (typeof props.onChange === 'function' || typeof props.onValueChange === 'function') mask |= HANDLER_CHANGE;
  if (typeof props.onFocus === 'function') mask |= HANDLER_FOCUS;
  if (typeof props.onBlur === 'function') mask |= HANDLER_BLUR | HANDLER_FOCUS;
  if (
    typeof props.onKeyDown === 'function' ||
    typeof props.onKeyDownCapture === 'function' ||
    typeof props.onKeyUp === 'function' ||
    typeof props.onKeyUpCapture === 'function'
  ) {
    mask |= HANDLER_KEY;
  }
  if (
    typeof props.onPointerDown === 'function' ||
    typeof props.onPointerMove === 'function' ||
    typeof props.onPointerUp === 'function' ||
    typeof props.onPointerCancel === 'function'
  ) {
    mask |= HANDLER_POINTER;
  }
  if (typeof props.onSubmit === 'function' || typeof props.onSubmitEditing === 'function') mask |= HANDLER_SUBMIT;
  if (typeof props.onLayout === 'function' || typeof props.onParentLayout === 'function') mask |= HANDLER_LAYOUT;
  if (
    typeof props.onLoad === 'function' ||
    typeof props.onError === 'function' ||
    typeof props.onCustomEvent === 'function'
  )
    mask |= HANDLER_LOAD;
  if (typeof props.onAnimationEnd === 'function') mask |= HANDLER_ANIMATION;
  if (typeof props.onTransitionEnd === 'function') mask |= HANDLER_TRANSITION;
  if (
    typeof props.onRequestClose === 'function' ||
    typeof props.onDismiss === 'function' ||
    typeof props.onClose === 'function' ||
    typeof props.onCancel === 'function' ||
    typeof props.onToggle === 'function'
  ) {
    mask |= HANDLER_DISMISS;
  }
  return mask;
}

function toFloat32Array(points) {
  if (points instanceof Float32Array) return points;
  if (Array.isArray(points) || ArrayBuffer.isView(points)) return new Float32Array(points);
  throw new Error('Invalid float buffer prop: expected Float32Array or number[]');
}

function float32Equal(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function resolveImageSource(props) {
  if (typeof props.src === 'string') return props.src;
  if (typeof props.source === 'string') return props.source;
  if (props.source && typeof props.source === 'object' && typeof props.source.uri === 'string') {
    return props.source.uri;
  }
  return null;
}

export function validateHydrationStrategy(strategy) {
  if (strategy === 'load' || strategy === 'idle' || strategy === 'interaction' || strategy === 'never') {
    return strategy;
  }
  if (typeof strategy === 'string' && /^after:\d+$/.test(strategy)) return strategy;
  throw new Error(`Invalid HydrationStrategy: "${String(strategy)}"`);
}

export function createRenderer(bnOverride) {
  const getBn = () => {
    const bn = bnOverride || globalThis.__bn;
    if (!bn) throw new Error('BakeNative: globalThis.__bn is not installed');
    return bn;
  };

  let currentUpdatePriority = NoEventPriority;
  const handlersByKey = new Map();
  const handleByKey = new Map();
  const hydratedKeys = new Set();
  const layoutEntries = new Set();
  const capturedPointers = new Map();
  let pendingHydrationCommit = false;
  let hydrationCommitScheduled = false;

  const metaByHandle = new WeakMap();
  const parentOf = new WeakMap();
  const domElementByHandle = new WeakMap();

  function getMeta(handle) {
    let m = metaByHandle.get(handle);
    if (!m) {
      m = {
        kind: -1,
        tagName: '',
        customType: 0,
        styleMap: null,
        extraStyle: '',
        className: '',
        text: undefined,
        value: '',
        checked: false,
        scrollTop: 0,
        scrollLeft: 0,
        imageSrc: null,
        floats: null,
        customPayload: null,
        attrs: new Map(),
        handlerMask: 0,
        key: undefined,
        firstChild: null,
        nextSibling: null,
        modalOpen: false,
        popoverOpen: false,
        onLayout: null,
        lastLayout: null,
      };
      metaByHandle.set(handle, m);
    }
    return m;
  }

  function ensureKey(bn, handle, meta) {
    if (meta.key === undefined && typeof bn.key === 'function') {
      meta.key = bn.key(handle);
    }
    if (meta.key !== undefined) {
      handleByKey.set(meta.key, handle);
    }
    return meta.key;
  }

  function getDomElement(handle) {
    if (!handle) return null;
    let el = domElementByHandle.get(handle);
    if (el) return el;
    const meta = getMeta(handle);
    el = {
      handle,
      nodeType: 1,
      get id() {
        const v = meta.attrs.get('id');
        return v !== undefined && v !== null ? String(v) : '';
      },
      set id(v) {
        const s = v == null ? '' : String(v);
        meta.attrs.set('id', s);
        const bn = getBn();
        if (typeof bn.attr === 'function') bn.attr(handle, 'id', s || null);
      },
      get tagName() {
        return meta.tagName ? String(meta.tagName).toUpperCase() : '';
      },
      get type() {
        const t = meta.attrs.get('type');
        if (t !== undefined && t !== null) return String(t);
        if (meta.tagName === 'textarea') return 'textarea';
        return '';
      },
      get value() {
        return meta.value;
      },
      set value(v) {
        const s = v == null ? '' : String(v);
        meta.value = s;
        const bn = getBn();
        if (typeof bn.attr === 'function') {
          bn.attr(handle, 'value', s);
          scheduleHydrationCommit(bn);
        }
      },
      get checked() {
        return Boolean(meta.checked);
      },
      set checked(v) {
        meta.checked = Boolean(v);
      },
      get scrollTop() {
        return meta.scrollTop;
      },
      set scrollTop(v) {
        meta.scrollTop = Number(v) || 0;
      },
      get scrollLeft() {
        return meta.scrollLeft;
      },
      set scrollLeft(v) {
        meta.scrollLeft = Number(v) || 0;
      },
      get dataset() {
        const out = {};
        for (const [k, v] of meta.attrs.entries()) {
          if (!k.startsWith('data-')) continue;
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          out[camel] = v === true ? 'true' : String(v);
        }
        return out;
      },
      getAttribute(name) {
        if (name === 'class' || name === 'className') {
          return meta.className || null;
        }
        if (!meta.attrs.has(name)) return null;
        const v = meta.attrs.get(name);
        return v === true ? 'true' : String(v);
      },
      focus() {
        const bn = getBn();
        if (typeof bn.focus === 'function') bn.focus(handle, false);
      },
      blur() {
        const bn = getBn();
        if (typeof bn.blur === 'function') bn.blur(handle);
      },
      scrollTo(optsOrX, y) {
        const bn = getBn();
        let sx = 0;
        let sy = 0;
        let animated = false;
        if (optsOrX && typeof optsOrX === 'object') {
          sx = Number(optsOrX.x ?? optsOrX.left ?? 0) || 0;
          sy = Number(optsOrX.y ?? optsOrX.top ?? 0) || 0;
          animated = Boolean(optsOrX.animated || optsOrX.behavior === 'smooth');
        } else {
          sx = Number(optsOrX) || 0;
          sy = Number(y) || 0;
        }
        meta.scrollLeft = sx;
        meta.scrollTop = sy;
        if (typeof bn.scrollTo === 'function') {
          bn.scrollTo(handle, sx, sy, animated);
        }
      },
      measure(cb) {
        const bn = getBn();
        const r = typeof bn.rect === 'function' ? bn.rect(handle) : { x: 0, y: 0, width: 0, height: 0 };
        if (typeof cb === 'function') cb(r.x, r.y, r.width, r.height, r.x, r.y);
        return r;
      },
      getBoundingClientRect() {
        const bn = getBn();
        const r = (typeof bn.rect === 'function' ? bn.rect(handle) : null) || { x: 0, y: 0, width: 0, height: 0 };
        const x = Number(r.x) || 0;
        const y = Number(r.y) || 0;
        const width = Number(r.width) || 0;
        const height = Number(r.height) || 0;
        return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
      },
      setTransform(a, b, c, d, tx, ty) {
        const bn = getBn();
        const bnTranslate = typeof bn.translate === 'function' ? bn.translate : null;
        if (b === undefined && a != null && typeof a === 'object' && a._pure === 1 && bnTranslate) {
          if (bnTranslate(handle, a._tx, a._ty) !== true) scheduleHydrationCommit(bn);
          return;
        }
        const hasTranslate = bnTranslate !== null;
        const hasTransform = typeof bn.transform === 'function';
        if (!hasTranslate && !hasTransform) return;
        let applied;
        if (b === undefined && a != null && (typeof a === 'object' || typeof a === 'string')) {
          const f = typeof a === 'object' ? a.$$bakeTransform : null;
          if (Array.isArray(f) && f.length === 3 && f[0] === 1) {
            applied = hasTranslate ? bnTranslate(handle, f[1], f[2]) : bn.transform(handle, 1, 0, 0, 1, f[1], f[2]);
          } else {
            const m = composeBakeTransformMatrix(a);
            if (!m) return;
            if (hasTranslate && m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) {
              applied = bnTranslate(handle, m[4], m[5]);
            } else if (hasTransform) {
              applied = bn.transform(handle, m[0], m[1], m[2], m[3], m[4], m[5]);
            } else {
              return;
            }
          }
        } else if (hasTranslate && a === 1 && b === 0 && c === 0 && d === 1) {
          applied = bnTranslate(handle, tx, ty);
        } else if (hasTransform) {
          applied = bn.transform(handle, a, b, c, d, tx, ty);
        } else {
          return;
        }
        if (applied !== true) {
          scheduleHydrationCommit(bn);
        }
      },
      setOpacity(v) {
        const bn = getBn();
        if (typeof bn.opacity === 'function') {
          bn.opacity(handle, v);
          scheduleHydrationCommit(bn);
        }
      },
      setPointerCapture(pointerId) {
        capturedPointers.set(pointerId, handle);
      },
      releasePointerCapture(pointerId) {
        if (capturedPointers.get(pointerId) === handle) capturedPointers.delete(pointerId);
      },
      hasPointerCapture(pointerId) {
        return capturedPointers.get(pointerId) === handle;
      },
      showPopover(opts) {
        const bn = getBn();
        const ld = meta.attrs.get('popover') !== 'manual';
        meta.popoverOpen = true;
        // The element that showed it (`{ source }`): a press inside it does not light-dismiss it.
        const source = opts?.source?.handle ?? null;
        if (typeof bn.showPopover === 'function') bn.showPopover(handle, ld, source);
        scheduleHydrationCommit(bn);
      },
      hidePopover() {
        const bn = getBn();
        meta.popoverOpen = false;
        if (typeof bn.hideOverlay === 'function') bn.hideOverlay(handle);
        scheduleHydrationCommit(bn);
      },
      togglePopover(opts) {
        const force = typeof opts === 'boolean' ? opts : opts?.force;
        const wantOpen = force === undefined ? !meta.popoverOpen : Boolean(force);
        if (wantOpen) el.showPopover(typeof opts === 'object' ? opts : undefined);
        else el.hidePopover();
        return wantOpen;
      },
      addEventListener(type, fn, options) {
        if (fn == null) return;
        const base = String(type).toLowerCase();
        if (!(base in REF_EVENT_MASK)) {
          const err = new Error(`E_UNSUPPORTED: addEventListener("${base}") is not supported on native targets.`);
          err.code = 'E_UNSUPPORTED';
          throw err;
        }
        const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
        const key = base + (capture ? 'capture' : '');
        if (!meta.refListeners) meta.refListeners = new Map();
        let set = meta.refListeners.get(key);
        if (!set) {
          set = new Set();
          meta.refListeners.set(key, set);
        }
        if (options?.once) {
          const once = function (event) {
            el.removeEventListener(type, once, options);
            return typeof fn === 'function' ? fn.call(this, event) : fn.handleEvent(event);
          };
          once.__bakeOnceOf = fn;
          set.add(once);
        } else {
          set.add(fn);
        }
        const bn = getBn();
        ensureKey(bn, handle, meta);
        const nextMask = (meta.propHandlerMask || 0) | computeRefListenerMask(meta);
        if (nextMask !== meta.handlerMask) {
          bn.handlers(handle, nextMask);
          meta.handlerMask = nextMask;
          scheduleHydrationCommit(bn);
        }
      },
      removeEventListener(type, fn, options) {
        if (!meta.refListeners) return;
        const base = String(type).toLowerCase();
        const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
        const key = base + (capture ? 'capture' : '');
        const set = meta.refListeners.get(key);
        if (!set) return;
        if (!set.delete(fn)) {
          for (const f of set) {
            if (f.__bakeOnceOf === fn) {
              set.delete(f);
              break;
            }
          }
        }
        if (set.size === 0) {
          meta.refListeners.delete(key);
          if (meta.refListeners.size === 0) meta.refListeners = null;
          const bn = getBn();
          const nextMask = (meta.propHandlerMask || 0) | computeRefListenerMask(meta);
          if (nextMask !== meta.handlerMask) {
            bn.handlers(handle, nextMask);
            meta.handlerMask = nextMask;
            scheduleHydrationCommit(bn);
          }
        }
      },
    };
    domElementByHandle.set(handle, el);
    return el;
  }

  function registerHandlers(bn, handle, meta, props) {
    ensureKey(bn, handle, meta);
    const propMask = computeHandlerMask(props);
    meta.propHandlerMask = propMask;
    const mask = propMask | computeRefListenerMask(meta);
    if (mask !== meta.handlerMask) {
      bn.handlers(handle, mask);
      meta.handlerMask = mask;
    }
    const layoutFn =
      typeof props.onLayout === 'function'
        ? props.onLayout
        : typeof props.onParentLayout === 'function'
          ? props.onParentLayout
          : null;
    if (layoutFn !== null) {
      meta.onLayout = layoutFn;
      layoutEntries.add(handle);
    } else if (meta.onLayout !== null) {
      meta.onLayout = null;
      meta.lastLayout = null;
      layoutEntries.delete(handle);
    }
    const hasCustomEvent = typeof props.onCustomEvent === 'function';
    if ((mask !== 0 || hasCustomEvent) && meta.key !== undefined) {
      handlersByKey.set(meta.key, {
        onPress: props.onPress || props.onClick || null,
        onScroll: props.onScroll || null,
        onBind: props.onBind || null,
        onUnbind: props.onUnbind || null,
        onInput: props.onInput || null,
        onInputCapture: props.onInputCapture || null,
        onBeforeInput: props.onBeforeInput || null,
        onBeforeInputCapture: props.onBeforeInputCapture || null,
        onCompositionStart: props.onCompositionStart || null,
        onCompositionStartCapture: props.onCompositionStartCapture || null,
        onCompositionUpdate: props.onCompositionUpdate || null,
        onCompositionUpdateCapture: props.onCompositionUpdateCapture || null,
        onCompositionEnd: props.onCompositionEnd || null,
        onCompositionEndCapture: props.onCompositionEndCapture || null,
        onChangeText: props.onChangeText || null,
        onChange: props.onChange || null,
        onValueChange: props.onValueChange || null,
        onFocus: props.onFocus || null,
        onBlur: props.onBlur || null,
        onKeyDown: props.onKeyDown || null,
        onKeyDownCapture: props.onKeyDownCapture || null,
        onKeyUp: props.onKeyUp || null,
        onKeyUpCapture: props.onKeyUpCapture || null,
        onPointerDown: props.onPointerDown || null,
        onPointerMove: props.onPointerMove || null,
        onPointerUp: props.onPointerUp || null,
        onPointerCancel: props.onPointerCancel || null,
        onSubmit: props.onSubmit || props.onSubmitEditing || null,
        onLayout: props.onLayout || props.onParentLayout || null,
        onLoad: props.onLoad || null,
        onError: props.onError || null,
        onAnimationEnd: props.onAnimationEnd || null,
        onTransitionEnd: props.onTransitionEnd || null,
        onRequestClose: props.onRequestClose || props.onDismiss || null,
        onClose: props.onClose || null,
        onCancel: props.onCancel || null,
        onToggle: props.onToggle || null,
        onCustomEvent: props.onCustomEvent || null,
      });
    } else if (meta.key !== undefined) {
      handlersByKey.delete(meta.key);
    }
  }

  function unregisterHandlers(handle) {
    layoutEntries.delete(handle);
    parentOf.delete(handle);
    const meta = metaByHandle.get(handle);
    if (meta) {
      meta.onLayout = null;
      meta.lastLayout = null;
      if (meta.key !== undefined) {
        handlersByKey.delete(meta.key);
        handleByKey.delete(meta.key);
        meta.key = undefined;
      }
    }
  }

  function syncAttributes(bn, handle, meta, props) {
    const canAttr = typeof bn.attr === 'function';
    const nextKeys = new Set();
    const propKeys = Object.keys(props);
    for (let i = 0; i < propKeys.length; i++) {
      const k = propKeys[i];
      if (!PASSTHROUGH_ATTR_SET.has(k) && !k.startsWith('data-') && !k.startsWith('aria-')) continue;
      const next = props[k];
      if (next === undefined || next === null || next === false) continue;
      nextKeys.add(k);
      const prev = meta.attrs.get(k);
      if (next !== prev) {
        const strVal =
          k === 'open' && meta.tagName === 'dialog' && next === true ? '' : next === true ? 'true' : String(next);
        if (canAttr) bn.attr(handle, k, strVal);
        meta.attrs.set(k, next);
      }
    }
    for (const k of [...meta.attrs.keys()]) {
      if (k === '__switchChecked') continue;
      if (!nextKeys.has(k)) {
        if (canAttr) bn.attr(handle, k, null);
        meta.attrs.delete(k);
      }
    }
    // RN Switch `value` boolean maps to `checked`
    if (meta.kind === TAG_ID.Switch && props.value !== undefined) {
      const chk = Boolean(props.value);
      if (meta.attrs.get('__switchChecked') !== chk) {
        if (canAttr) bn.attr(handle, 'checked', chk ? 'true' : 'false');
        meta.attrs.set('__switchChecked', chk);
      }
    }
  }

  function syncInputPayload(bn, handle, meta, type, props, isInitial) {
    const inputType = String(props.type || '').toLowerCase();
    const isRange = type === 'input' && inputType === 'range';
    const isTextLike =
      type === 'TextInput' ||
      type === 'bake-textinput' ||
      type === 'textarea' ||
      (type === 'input' && inputType !== 'checkbox' && inputType !== 'radio' && inputType !== 'range');
    if (isRange) {
      const min = props.min !== undefined ? Number(props.min) : 0;
      const max = props.max !== undefined ? Number(props.max) : 1;
      const rawVal =
        props.value !== undefined
          ? props.value
          : isInitial && props.defaultValue !== undefined
            ? props.defaultValue
            : undefined;
      const value = rawVal !== undefined ? Number(rawVal) : min;
      const payload = { min, max, value };
      if (props.step !== undefined) payload.step = Number(props.step);
      const json = JSON.stringify(payload);
      if (json !== meta.customPayload && typeof bn.customPayload === 'function') {
        bn.customPayload(handle, json);
        meta.customPayload = json;
      }
      return;
    }
    if (!isTextLike) return;
    if (isInitial && props.value === undefined && props.defaultValue !== undefined && typeof bn.attr === 'function') {
      bn.attr(handle, 'value', String(props.defaultValue));
    }
    const secure = Boolean(props.secureTextEntry || inputType === 'password');
    if (secure && typeof bn.attr === 'function') {
      bn.attr(handle, 'secureTextEntry', 'true');
    }
    const payload = {};
    if (props.placeholder !== undefined) payload.placeholder = String(props.placeholder);
    if (props.value !== undefined) payload.value = String(props.value);
    else if (isInitial && props.defaultValue !== undefined) payload.value = String(props.defaultValue);
    if (props.defaultValue !== undefined) payload.defaultValue = String(props.defaultValue);
    if (secure || props.secureTextEntry !== undefined) payload.secureTextEntry = secure;
    if (props.type !== undefined) payload.type = String(props.type);
    if (props.min !== undefined) payload.min = props.min;
    if (props.max !== undefined) payload.max = props.max;
    if (props.step !== undefined) payload.step = props.step;
    if (props.readOnly !== undefined) payload.readOnly = Boolean(props.readOnly);
    if (props.maxLength !== undefined) payload.maxLength = Number(props.maxLength);
    const inputMode = props.inputMode ?? props.inputmode;
    const enterKeyHint = props.enterKeyHint ?? props.enterkeyhint;
    const autoCapitalize = props.autoCapitalize ?? props.autocapitalize;
    const autoCorrect = props.autoCorrect ?? props.autocorrect;
    const spellCheck = props.spellCheck ?? props.spellcheck;
    const autoComplete = props.autoComplete ?? props.autocomplete;
    if (inputMode !== undefined) payload.inputMode = String(inputMode);
    if (enterKeyHint !== undefined) payload.enterKeyHint = String(enterKeyHint);
    if (props.keyboardType !== undefined) {
      payload.keyboardType = String(props.keyboardType);
    } else {
      const mode = String(inputMode ?? props.type ?? '').toLowerCase();
      if (mode === 'email') payload.keyboardType = 'email-address';
      else if (mode === 'numeric' || mode === 'number') payload.keyboardType = 'number-pad';
      else if (mode === 'decimal') payload.keyboardType = 'decimal-pad';
      else if (mode === 'tel') payload.keyboardType = 'phone-pad';
      else if (mode === 'url') payload.keyboardType = 'url';
    }
    if (autoCapitalize !== undefined) payload.autoCapitalize = String(autoCapitalize);
    if (autoCorrect !== undefined) payload.autoCorrect = autoCorrect;
    if (spellCheck !== undefined) payload.spellCheck = spellCheck === 'false' ? false : Boolean(spellCheck);
    if (autoComplete !== undefined) payload.autoComplete = String(autoComplete);
    const retKey = props.returnKeyType ?? enterKeyHint;
    if (retKey !== undefined) payload.returnKeyType = String(retKey);
    if (Object.keys(payload).length > 0 && typeof bn.customPayload === 'function') {
      const json = JSON.stringify(payload);
      if (json !== meta.customPayload) {
        bn.customPayload(handle, json);
        meta.customPayload = json;
      }
    }
  }

  function applyHtmlSizeAttrs(type, props, styleMap) {
    if (type !== 'img' && type !== 'Image' && type !== 'svg') return;
    if (!styleMap.has(STYLE_KEY.width) && props.width !== undefined && props.width !== null) {
      const d = parseDim(props.width);
      if (d && Number.isFinite(d.value) && d.value > 0) styleMap.set(STYLE_KEY.width, d);
    }
    if (!styleMap.has(STYLE_KEY.height) && props.height !== undefined && props.height !== null) {
      const d = parseDim(props.height);
      if (d && Number.isFinite(d.value) && d.value > 0) styleMap.set(STYLE_KEY.height, d);
    }
  }

  function applyInitialOrHydratedProps(bn, handle, type, props) {
    const meta = getMeta(handle);
    meta.tagName = type;
    ensureKey(bn, handle, meta);

    if (props.value !== undefined) {
      meta.value = String(props.value);
    } else if (props.defaultValue !== undefined) {
      meta.value = String(props.defaultValue);
    }
    if (props.checked !== undefined) {
      meta.checked = Boolean(props.checked);
    } else if (props.defaultChecked !== undefined) {
      meta.checked = Boolean(props.defaultChecked);
    } else if (meta.kind === TAG_ID.Switch && props.value !== undefined) {
      meta.checked = Boolean(props.value);
    }

    const cls = props.className ?? props.class ?? '';
    if (cls && typeof bn.className === 'function') {
      const s = String(cls);
      bn.className(handle, s);
      meta.className = s;
    }

    const styleMap = encodePropsStyles(props);
    applyHtmlSizeAttrs(type, props, styleMap);
    for (const [keyId, entry] of styleMap.entries()) {
      bn.style(handle, keyId, entry.value, entry.unit);
    }
    meta.styleMap = styleMap;

    const extraCss = encodeExtraInlineCss(props.style);
    if (extraCss !== meta.extraStyle) {
      if (typeof bn.attr === 'function') bn.attr(handle, 'style', extraCss || null);
      meta.extraStyle = extraCss;
    }

    if (TEXT_TAG_SET.has(type) && isFlatTextChildren(props.children)) {
      const text = extractTextContent(props.children);
      bn.text(handle, text);
      meta.text = text;
    }

    const imgSrc = resolveImageSource(props);
    if ((type === 'Image' || type === 'img') && imgSrc !== null && typeof bn.image === 'function') {
      bn.image(handle, imgSrc);
      meta.imageSrc = imgSrc;
    }

    if (
      (type === 'Chart' || type === 'bake-chart' || type === 'Custom' || type === 'bake-custom') &&
      props.points != null
    ) {
      const pts = toFloat32Array(props.points);
      bn.chart(handle, pts);
      meta.floats = pts;
    }

    if (props.customPayload != null && typeof bn.customPayload === 'function') {
      const p = typeof props.customPayload === 'string' ? props.customPayload : JSON.stringify(props.customPayload);
      bn.customPayload(handle, p);
      meta.customPayload = p;
    } else {
      syncInputPayload(bn, handle, meta, type, props, true);
    }

    if ((type === 'Modal' || type === 'bake-modal') && props.visible && typeof bn.showModal === 'function') {
      bn.showModal(handle);
      meta.modalOpen = true;
    }

    syncAttributes(bn, handle, meta, props);
    registerHandlers(bn, handle, meta, props);
  }

  function applyUpdatedProps(bn, handle, type, prevProps, nextProps) {
    const meta = getMeta(handle);
    meta.tagName = type;
    ensureKey(bn, handle, meta);

    if (nextProps.value !== undefined) {
      meta.value = String(nextProps.value);
      if (meta.lastChangeDispatchedValue !== undefined) {
        meta.lastChangeDispatchedValue = meta.value;
      }
    }
    if (nextProps.checked !== undefined) {
      meta.checked = Boolean(nextProps.checked);
    } else if (meta.kind === TAG_ID.Switch && nextProps.value !== undefined) {
      meta.checked = Boolean(nextProps.value);
    }

    const nextCls =
      nextProps.className != null
        ? String(nextProps.className)
        : nextProps.class != null
          ? String(nextProps.class)
          : '';
    if (nextCls !== meta.className && typeof bn.className === 'function') {
      bn.className(handle, nextCls);
      meta.className = nextCls;
    }

    const prevMap = meta.styleMap || encodePropsStyles(prevProps);
    const nextMap = encodePropsStyles(nextProps);
    applyHtmlSizeAttrs(type, nextProps, nextMap);

    for (const [keyId, nextEntry] of nextMap.entries()) {
      const prevEntry = prevMap.get(keyId);
      if (!prevEntry || prevEntry.value !== nextEntry.value || prevEntry.unit !== nextEntry.unit) {
        bn.style(handle, keyId, nextEntry.value, nextEntry.unit);
      }
    }
    for (const keyId of prevMap.keys()) {
      if (!nextMap.has(keyId)) {
        bn.style(handle, keyId, 0, UNIT_UNSET);
      }
    }
    meta.styleMap = nextMap;

    const nextExtraCss = encodeExtraInlineCss(nextProps.style);
    if (nextExtraCss !== meta.extraStyle) {
      if (typeof bn.attr === 'function') bn.attr(handle, 'style', nextExtraCss || null);
      meta.extraStyle = nextExtraCss;
    }

    if (TEXT_TAG_SET.has(type) && isFlatTextChildren(nextProps.children)) {
      const nextText = extractTextContent(nextProps.children);
      if (nextText !== meta.text) {
        bn.text(handle, nextText);
        meta.text = nextText;
      }
    }

    if (type === 'Image' || type === 'img') {
      const nextSrc = resolveImageSource(nextProps);
      if (nextSrc !== meta.imageSrc && typeof bn.image === 'function') {
        bn.image(handle, nextSrc || '');
        meta.imageSrc = nextSrc;
      }
    }

    if (type === 'Chart' || type === 'bake-chart' || type === 'Custom' || type === 'bake-custom') {
      if (nextProps.points !== undefined) {
        const nextPts = nextProps.points != null ? toFloat32Array(nextProps.points) : new Float32Array(0);
        if (!float32Equal(meta.floats, nextPts)) {
          bn.chart(handle, nextPts);
          meta.floats = nextPts;
        }
      }
      if (nextProps.customPayload !== undefined && typeof bn.customPayload === 'function') {
        const p =
          nextProps.customPayload == null
            ? ''
            : typeof nextProps.customPayload === 'string'
              ? nextProps.customPayload
              : JSON.stringify(nextProps.customPayload);
        if (p !== meta.customPayload) {
          bn.customPayload(handle, p);
          meta.customPayload = p;
        }
      }
    } else if (nextProps.customPayload == null) {
      syncInputPayload(bn, handle, meta, type, nextProps, false);
    }

    if (type === 'Modal' || type === 'bake-modal') {
      const wantOpen = Boolean(nextProps.visible || nextProps.open);
      if (wantOpen !== meta.modalOpen) {
        if (wantOpen && typeof bn.showModal === 'function') bn.showModal(handle);
        else if (!wantOpen && typeof bn.hideOverlay === 'function') bn.hideOverlay(handle);
        meta.modalOpen = wantOpen;
      }
    }

    syncAttributes(bn, handle, meta, nextProps);
    registerHandlers(bn, handle, meta, nextProps);
  }

  function linkHydrationChildren(nodes, parentHandle) {
    if (!nodes || nodes.length === 0) return null;
    const bn = getBn();
    let first = null;
    let prevMeta = null;
    for (let i = 0; i < nodes.length; i++) {
      const item = nodes[i];
      const meta = getMeta(item.h);
      meta.kind = item.kind;
      meta.customType = item.customType || 0;
      ensureKey(bn, item.h, meta);
      if (parentHandle) parentOf.set(item.h, parentHandle);
      meta.firstChild = linkHydrationChildren(item.children, item.h);
      meta.nextSibling = null;
      if (first === null) first = item.h;
      if (prevMeta !== null) prevMeta.nextSibling = item.h;
      prevMeta = meta;
    }
    return first;
  }

  function flushLayoutListeners(syncFlush = false) {
    if (layoutEntries.size === 0) return;
    const bn = getBn();
    if (typeof bn.rect !== 'function') return;
    const pending = [];
    for (const handle of [...layoutEntries]) {
      const meta = metaByHandle.get(handle);
      if (!meta || typeof meta.onLayout !== 'function') {
        layoutEntries.delete(handle);
        continue;
      }
      const r = bn.rect(handle);
      if (!r) continue;
      const x = Number(r.x) || 0;
      const y = Number(r.y) || 0;
      const width = Number(r.width) || 0;
      const height = Number(r.height) || 0;
      if (!(width > 0 || height > 0)) continue;
      const prev = meta.lastLayout;
      if (prev && prev.x === x && prev.y === y && prev.width === width && prev.height === height) {
        continue;
      }
      meta.lastLayout = { x, y, width, height };
      const layout = { x, y, width, height };
      pending.push({
        fn: meta.onLayout,
        ev: { x, y, width, height, nativeEvent: { layout } },
      });
    }
    if (pending.length === 0) return;
    const run = () => {
      for (let i = 0; i < pending.length; i++) {
        try {
          pending[i].fn(pending[i].ev);
        } catch {}
      }
    };
    if (syncFlush) {
      const prevPriority = currentUpdatePriority;
      try {
        currentUpdatePriority = DefaultEventPriority;
        flushSyncWorkCompat(run);
      } finally {
        currentUpdatePriority = prevPriority;
      }
    } else {
      run();
    }
  }

  function scheduleHydrationCommit(bn) {
    pendingHydrationCommit = true;
    if (!hydrationCommitScheduled) {
      hydrationCommitScheduled = true;
      queueMicrotask(() => {
        hydrationCommitScheduled = false;
        if (pendingHydrationCommit) {
          pendingHydrationCommit = false;
          bn.commit();
          flushLayoutListeners(false);
        }
      });
    }
  }

  const hostConfig = {
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: true,
    supportsMicrotasks: true,
    supportsResources: false,
    supportsSingletons: false,
    isPrimaryRenderer: true,
    noTimeout: -1,
    NotPendingTransition: null,
    HostTransitionContext,

    scheduleMicrotask(fn) {
      queueMicrotask(fn);
    },
    scheduleTimeout(fn, delay) {
      return setTimeout(fn, delay);
    },
    cancelTimeout(id) {
      clearTimeout(id);
    },

    getRootHostContext() {
      return NO_CONTEXT;
    },
    getChildHostContext() {
      return NO_CONTEXT;
    },
    getPublicInstance(instance) {
      return getDomElement(instance);
    },
    prepareForCommit() {
      return null;
    },
    resetAfterCommit(containerInfo) {
      if (containerInfo && containerInfo._skipCommit) return;
      getBn().commit();
      flushLayoutListeners(false);
    },
    preparePortalMount() {},
    maySuspendCommit() {
      return false;
    },
    preloadInstance() {
      return true;
    },
    startSuspendingCommit() {},
    suspendInstance() {},
    waitForCommitToBeReady() {
      return null;
    },
    shouldAttemptEagerTransition() {
      return false;
    },
    trackSchedulerEvent() {},
    resolveEventType() {
      return null;
    },
    resolveEventTimeStamp() {
      return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    },
    setCurrentUpdatePriority(newPriority) {
      currentUpdatePriority = newPriority;
    },
    getCurrentUpdatePriority() {
      return currentUpdatePriority;
    },
    resolveUpdatePriority() {
      return currentUpdatePriority !== NoEventPriority ? currentUpdatePriority : DefaultEventPriority;
    },
    requestPostPaintCallback(callback) {
      queueMicrotask(() => callback(Date.now()));
    },

    shouldSetTextContent(type, props) {
      return TEXT_TAG_SET.has(type) && isFlatTextChildren(props.children);
    },

    createInstance(type, props) {
      const bn = getBn();
      let handle;
      let tagId;
      let customType = 0;
      if ((type === 'Custom' || type === 'bake-custom') && props.customTypeId) {
        tagId = TAG_ID.Custom;
        customType = props.customTypeId;
        handle = bn.createCustom(customType);
      } else {
        tagId = resolveTag(type);
        handle = bn.create(tagId);
      }
      const meta = getMeta(handle);
      meta.kind = tagId;
      meta.customType = customType;
      applyInitialOrHydratedProps(bn, handle, type, props);
      return handle;
    },

    createTextInstance(text) {
      const bn = getBn();
      const handle = bn.create(TAG_ID.span);
      const meta = getMeta(handle);
      meta.kind = TAG_ID.span;
      meta.tagName = 'span';
      ensureKey(bn, handle, meta);
      bn.text(handle, text);
      meta.text = text;
      return handle;
    },

    appendInitialChild(parent, child) {
      parentOf.set(child, parent);
      getBn().insert(parent, child, null);
    },
    finalizeInitialChildren() {
      return false;
    },

    appendChild(parent, child) {
      parentOf.set(child, parent);
      getBn().insert(parent, child, null);
    },
    appendChildToContainer(container, child) {
      parentOf.set(child, container.root);
      getBn().insert(container.root, child, null);
    },
    insertBefore(parent, child, beforeChild) {
      parentOf.set(child, parent);
      getBn().insert(parent, child, beforeChild);
    },
    insertInContainerBefore(container, child, beforeChild) {
      parentOf.set(child, container.root);
      getBn().insert(container.root, child, beforeChild);
    },
    removeChild(parent, child) {
      unregisterHandlers(child);
      getBn().remove(parent, child);
    },
    removeChildFromContainer(container, child) {
      unregisterHandlers(child);
      getBn().remove(container.root, child);
    },
    clearContainer(container) {
      for (const k of hydratedKeys) {
        const h = handleByKey.get(k);
        if (h) {
          layoutEntries.delete(h);
          parentOf.delete(h);
        }
        handlersByKey.delete(k);
        handleByKey.delete(k);
      }
      hydratedKeys.clear();
      getBn().clear(container.root);
    },

    commitUpdate(instance, type, prevProps, nextProps) {
      applyUpdatedProps(getBn(), instance, type, prevProps, nextProps);
    },
    commitTextUpdate(textInstance, oldText, newText) {
      if (oldText !== newText) {
        const meta = getMeta(textInstance);
        getBn().text(textInstance, newText);
        meta.text = newText;
      }
    },
    resetTextContent(instance) {
      const meta = getMeta(instance);
      if (meta.text !== '') {
        getBn().text(instance, '');
        meta.text = '';
      }
    },
    hideInstance() {},
    hideTextInstance() {},
    unhideInstance() {},
    unhideTextInstance() {},

    detachDeletedInstance(instance) {
      unregisterHandlers(instance);
      const meta = metaByHandle.get(instance);
      if (meta) {
        meta.firstChild = null;
        meta.nextSibling = null;
        meta.styleMap = null;
      }
    },

    // --- Hydration hooks (viewsCreatedOnAdopt = 0) ---
    getFirstHydratableChildWithinContainer(container) {
      const tree = container._hydrationTree;
      if (!tree) return null;
      container._hydrationTree = null;
      return linkHydrationChildren(tree.children, container.root);
    },
    getFirstHydratableChild(parentInstance) {
      const meta = metaByHandle.get(parentInstance);
      return meta ? meta.firstChild : null;
    },
    getNextHydratableSibling(instance) {
      const meta = metaByHandle.get(instance);
      return meta ? meta.nextSibling : null;
    },
    canHydrateInstance(instance, type) {
      const tagId = resolveTag(type);
      const meta = metaByHandle.get(instance);
      return meta && meta.kind === tagId ? instance : null;
    },
    canHydrateTextInstance(instance) {
      const meta = metaByHandle.get(instance);
      return meta && meta.kind === TAG_ID.span ? instance : null;
    },
    canHydrateSuspenseInstance() {
      return null;
    },
    canHydrateActivityInstance() {
      return null;
    },
    isSuspenseInstancePending() {
      return false;
    },
    isSuspenseInstanceFallback() {
      return false;
    },
    getSuspenseInstanceFallbackErrorDetails() {
      return { digest: undefined };
    },
    registerSuspenseInstanceRetry() {},
    getNextHydratableInstanceAfterSuspenseInstance() {
      return null;
    },
    getFirstHydratableChildWithinSuspenseInstance() {
      return null;
    },
    getNextHydratableInstanceAfterActivityInstance() {
      return null;
    },
    getFirstHydratableChildWithinActivityInstance() {
      return null;
    },

    hydrateInstance(instance, _type, props) {
      const meta = getMeta(instance);
      meta._hydratedProps = props;
      return true;
    },
    hydrateTextInstance(textInstance, text) {
      const bn = getBn();
      const meta = getMeta(textInstance);
      bn.text(textInstance, text);
      meta.text = text;
      scheduleHydrationCommit(bn);
      return true;
    },
    hydrateSuspenseInstance() {},
    hydrateActivityInstance() {},
    finalizeHydratedChildren() {
      return true;
    },
    commitHydratedInstance(instance, type, props) {
      const bn = getBn();
      applyInitialOrHydratedProps(bn, instance, type, props);
      const meta = metaByHandle.get(instance);
      if (meta && meta.key !== undefined) hydratedKeys.add(meta.key);
      scheduleHydrationCommit(bn);
    },
    commitHydratedContainer() {},
    commitHydratedSuspenseInstance() {},
    commitHydratedActivityInstance() {},
    flushHydrationEvents() {},
    shouldDeleteUnhydratedTailInstances() {
      return true;
    },
    didNotMatchHydratedContainerTextInstance() {},
    didNotMatchHydratedTextInstance() {},
    didNotHydrateContainerInstance() {},
    didNotHydrateInstance() {},
    didNotFindHydratableContainerInstance() {},
    didNotFindHydratableContainerTextInstance() {},
    didNotFindHydratableContainerSuspenseInstance() {},
    didNotFindHydratableInstance() {},
    didNotFindHydratableTextInstance() {},
    didNotFindHydratableSuspenseInstance() {},
    errorHydratingContainer() {},
    diffHydratedPropsForDevWarnings() {
      return null;
    },
    diffHydratedTextForDevWarnings() {
      return null;
    },
    describeHydratableInstanceForDevWarnings(instance) {
      const meta = metaByHandle.get(instance);
      return meta ? `kind(${meta.kind})` : 'unknown';
    },
    validateHydratableInstance() {},
    validateHydratableTextInstance() {},
  };

  const reconciler = Reconciler(hostConfig);

  function defaultErrorHandler(err) {
    if (typeof globalThis.__bnOnError === 'function') {
      globalThis.__bnOnError(err);
      return;
    }
    if (typeof console !== 'undefined' && console.error) console.error(err);
  }

  function flushSyncWorkCompat(fn) {
    if (typeof reconciler.flushSyncFromReconciler === 'function') {
      return reconciler.flushSyncFromReconciler(fn);
    }
    if (typeof reconciler.flushSync === 'function') return reconciler.flushSync(fn);
    return fn();
  }

  function createRoot(options = {}) {
    const bn = getBn();
    const {
      strictMode = false,
      onUncaughtError = defaultErrorHandler,
      onCaughtError = defaultErrorHandler,
      onRecoverableError = defaultErrorHandler,
    } = options;
    const containerInfo = {
      root: bn.root(),
      _hydrationTree: null,
      _skipCommit: false,
    };
    const fiberRoot = reconciler.createContainer(
      containerInfo,
      ConcurrentRoot,
      null,
      strictMode,
      null,
      '',
      onUncaughtError,
      onCaughtError,
      onRecoverableError,
      null,
    );
    return {
      render(element) {
        reconciler.updateContainerSync(element, fiberRoot, null, null);
        reconciler.flushSyncWork();
      },
      unmount() {
        reconciler.updateContainerSync(null, fiberRoot, null, null);
        reconciler.flushSyncWork();
      },
      _fiberRoot: fiberRoot,
      _containerInfo: containerInfo,
    };
  }

  function hydrateRoot(element, options = {}) {
    const bn = getBn();
    const {
      hydrationStrategy = 'load',
      strictMode = false,
      onUncaughtError = defaultErrorHandler,
      onCaughtError = defaultErrorHandler,
      onRecoverableError = defaultErrorHandler,
    } = options;
    validateHydrationStrategy(hydrationStrategy);

    const tree = bn.takeHydrationTree();
    if (!tree) {
      const root = createRoot({ strictMode, onUncaughtError, onCaughtError, onRecoverableError });
      root.render(element);
      return { ...root, hydrated: false };
    }

    const containerInfo = {
      root: tree.root,
      _hydrationTree: tree,
      _skipCommit: false,
    };

    const prevPriority = currentUpdatePriority;
    let fiberRoot;
    try {
      currentUpdatePriority = DiscreteEventPriority;
      fiberRoot = reconciler.createHydrationContainer(
        element,
        null,
        containerInfo,
        ConcurrentRoot,
        null,
        strictMode,
        null,
        '',
        onUncaughtError,
        onCaughtError,
        onRecoverableError,
        null,
        null,
      );
      reconciler.flushSyncWork();
    } catch (e) {
      defaultErrorHandler(e);
      throw e;
    } finally {
      currentUpdatePriority = prevPriority;
    }

    return {
      hydrated: true,
      render(nextElement) {
        reconciler.updateContainerSync(nextElement, fiberRoot, null, null);
        reconciler.flushSyncWork();
      },
      unmount() {
        reconciler.updateContainerSync(null, fiberRoot, null, null);
        reconciler.flushSyncWork();
      },
      _fiberRoot: fiberRoot,
      _containerInfo: containerInfo,
    };
  }

  // Chain globalThis.__bnOnViewportChange so native layoutSubviews / set_viewport
  // immediately flushes React onLayout listeners without clobbering Octane or sibling renderers.
  const prevViewportChangeHook =
    typeof globalThis.__bnOnViewportChange === 'function' ? globalThis.__bnOnViewportChange : null;
  globalThis.__bnOnViewportChange = (...args) => {
    if (prevViewportChangeHook) {
      try {
        prevViewportChangeHook(...args);
      } catch {}
    }
    flushLayoutListeners(true);
  };

  function dispatch(key, type, payload, extra) {
    const rawType = String(type || '');
    const evType = rawType.toLowerCase();

    if ((evType === 'resize' || evType === 'layout') && key === 0) {
      flushLayoutListeners(true);
      return 1;
    }

    let parsed = null;
    if (extra !== null && typeof extra === 'object') {
      parsed = extra;
    } else if (typeof extra === 'string' && extra.length > 0 && extra[0] === '{') {
      try {
        parsed = JSON.parse(extra);
      } catch {}
    }

    let targetHandle = handleByKey.get(key) || null;
    if (
      (evType === 'pointermove' || evType === 'pointerup' || evType === 'pointercancel') &&
      parsed &&
      parsed.pointerId != null
    ) {
      const capHandle = capturedPointers.get(parsed.pointerId);
      if (capHandle) targetHandle = capHandle;
      if (evType === 'pointerup' || evType === 'pointercancel') {
        capturedPointers.delete(parsed.pointerId);
      }
    }

    const directEntry = handlersByKey.get(key);
    if (!targetHandle && !directEntry) return 0;

    const prevPriority = currentUpdatePriority;
    try {
      // Native list slot bind/unbind
      if (evType === 'bind') {
        const entry = (targetHandle ? handlersByKey.get(metaByHandle.get(targetHandle)?.key) : null) || directEntry;
        if (!entry?.onBind) return 0;
        const slotIdx = Math.floor(payload / 16777216);
        const rowPos = payload - slotIdx * 16777216;
        currentUpdatePriority = ContinuousEventPriority;
        flushSyncWorkCompat(() => entry.onBind(slotIdx, rowPos));
        return 1;
      }
      if (evType === 'unbind') {
        const entry = (targetHandle ? handlersByKey.get(metaByHandle.get(targetHandle)?.key) : null) || directEntry;
        if (!entry?.onUnbind) return 0;
        entry.onUnbind(payload);
        return 1;
      }
      if (evType === 'layout') {
        const entry = (targetHandle ? handlersByKey.get(metaByHandle.get(targetHandle)?.key) : null) || directEntry;
        if (!entry?.onLayout) return 0;
        const layout = parsed || {};
        currentUpdatePriority = DefaultEventPriority;
        flushSyncWorkCompat(() => entry.onLayout({ ...layout, nativeEvent: { layout } }));
        return 1;
      }

      const targetMeta = targetHandle ? getMeta(targetHandle) : null;
      const targetEl = targetHandle ? getDomElement(targetHandle) : null;
      const isCheckbox =
        targetMeta != null &&
        (targetMeta.kind === TAG_ID.Switch ||
          (targetMeta.tagName === 'input' && String(targetMeta.attrs.get('type') || '').toLowerCase() === 'checkbox'));

      // Update target meta state before firing handlers
      let keyStr = '';
      let codeStr = '';
      let keyCodeNum = 0;
      let toggleNewState;
      let toggleOldState;
      let rawChangeVal;
      const isInputJson =
        evType === 'input' &&
        parsed !== null &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        'value' in parsed;
      const isCompositionEvent =
        evType === 'compositionstart' || evType === 'compositionupdate' || evType === 'compositionend';
      const isDialogDismiss = evType === 'dismiss' && targetMeta?.tagName === 'dialog';
      const isPopoverDismiss =
        evType === 'dismiss' &&
        !isDialogDismiss &&
        Boolean(targetMeta?.popoverOpen || targetMeta?.attrs?.has('popover'));

      if (evType === 'input') {
        const text = isInputJson
          ? String(parsed.value ?? '')
          : extra !== undefined && extra !== null
            ? String(extra)
            : String(payload ?? '');
        if (targetMeta) targetMeta.value = text;
      } else if (evType === 'beforeinput') {
        if (parsed && typeof parsed.value === 'string' && targetMeta) {
          targetMeta.value = parsed.value;
        }
      } else if (evType === 'change') {
        rawChangeVal =
          parsed && parsed.value !== undefined ? parsed.value : extra !== undefined && extra !== null ? extra : payload;
        if (isCheckbox) {
          const chk =
            typeof rawChangeVal === 'boolean'
              ? rawChangeVal
              : typeof rawChangeVal === 'number'
                ? rawChangeVal !== 0
                : rawChangeVal !== 'false' && rawChangeVal !== '0' && Boolean(rawChangeVal);
          if (targetMeta) targetMeta.checked = chk;
        } else {
          const strVal = rawChangeVal !== undefined && rawChangeVal !== null ? String(rawChangeVal) : '';
          if (targetMeta) {
            targetMeta.value = strVal;
            targetMeta.checked = Boolean(rawChangeVal && rawChangeVal !== 'false' && rawChangeVal !== '0');
          }
        }
      } else if (evType === 'keydown' || evType === 'keyup') {
        if (parsed && parsed.value !== undefined && targetMeta) {
          targetMeta.value = String(parsed.value);
        }
        keyStr =
          parsed && typeof parsed.key === 'string'
            ? parsed.key
            : !parsed && extra !== undefined && extra !== null
              ? String(extra)
              : String(payload ?? '');
        codeStr = parsed && typeof parsed.code === 'string' ? parsed.code : keyStr;
        keyCodeNum =
          parsed && typeof parsed.keyCode === 'number'
            ? parsed.keyCode
            : typeof payload === 'number' && payload > 0
              ? payload
              : keyStr === 'Enter'
                ? 13
                : keyStr === 'Escape'
                  ? 27
                  : keyStr === 'Tab'
                    ? 9
                    : keyStr === 'Backspace'
                      ? 8
                      : keyStr.length === 1
                        ? keyStr.charCodeAt(0)
                        : 0;
      } else if (evType === 'submit') {
        if (targetMeta) {
          if (parsed && parsed.value !== undefined) {
            targetMeta.value = String(parsed.value);
          } else if (typeof extra === 'string' && !parsed) {
            targetMeta.value = extra;
          }
        }
      } else if (evType === 'scroll') {
        const sy = parsed && parsed.y !== undefined ? Number(parsed.y) : typeof payload === 'number' ? payload : 0;
        const sx = parsed && parsed.x !== undefined ? Number(parsed.x) : 0;
        if (targetMeta) {
          targetMeta.scrollTop = sy;
          targetMeta.scrollLeft = sx;
        }
      } else if (evType === 'toggle' || evType === 'dismiss') {
        toggleNewState = parsed?.newState;
        toggleOldState = parsed?.oldState;
        if (evType === 'dismiss') {
          if (isDialogDismiss && targetMeta) {
            targetMeta.modalOpen = false;
            targetMeta.attrs.delete('open');
          } else if (isPopoverDismiss) {
            if (toggleNewState === undefined) toggleNewState = 'closed';
            if (toggleOldState === undefined) toggleOldState = 'open';
            if (targetMeta) targetMeta.popoverOpen = false;
          } else {
            if (toggleNewState === undefined) toggleNewState = 'closed';
            if (toggleOldState === undefined) toggleOldState = 'open';
            if (targetMeta) targetMeta.popoverOpen = false;
          }
        } else {
          if (toggleNewState === undefined) {
            const trimmed = typeof extra === 'string' ? extra.trim() : '';
            toggleNewState =
              trimmed === 'open' || trimmed === 'closed' ? trimmed : targetMeta?.popoverOpen ? 'closed' : 'open';
          }
          if (toggleOldState === undefined) {
            toggleOldState = toggleNewState === 'open' ? 'closed' : 'open';
          }
          if (targetMeta) targetMeta.popoverOpen = toggleNewState === 'open';
        }
      }

      // Build ancestor path for bubbling events
      const path = [];
      if (targetHandle) {
        path.push(targetHandle);
        if (BUBBLING_EVENTS.has(evType)) {
          let cur = parentOf.get(targetHandle);
          while (cur) {
            path.push(cur);
            cur = parentOf.get(cur);
          }
        }
      }

      let propagationStopped = false;
      let defaultPrevented = false;
      const timeStamp = parsed && typeof parsed.timeStamp === 'number' ? parsed.timeStamp : Date.now();
      const resolvedType =
        evType === 'press' ? 'click' : isDialogDismiss ? 'close' : isPopoverDismiss ? 'toggle' : evType;
      const cancelable =
        evType === 'keydown'
          ? true
          : evType === 'keyup' ||
              evType === 'input' ||
              isCompositionEvent ||
              resolvedType === 'close' ||
              resolvedType === 'toggle'
            ? false
            : evType === 'beforeinput'
              ? parsed?.cancelable !== false
              : evType === 'cancel'
                ? true
                : parsed?.cancelable !== undefined
                  ? Boolean(parsed.cancelable)
                  : true;
      const ev = {
        type: resolvedType,
        target: targetEl,
        currentTarget: targetEl,
        bubbles: BUBBLING_EVENTS.has(evType),
        cancelable,
        eventPhase: 2,
        timeStamp,
        get defaultPrevented() {
          return defaultPrevented;
        },
        preventDefault() {
          if (ev.cancelable !== false) defaultPrevented = true;
        },
        stopPropagation() {
          propagationStopped = true;
        },
        stopImmediatePropagation() {
          propagationStopped = true;
        },
        persist() {},
        nativeEvent: {},
      };

      if (evType === 'press' || evType === 'click') {
        ev.nativeEvent = { payload };
      } else if (evType === 'scroll') {
        const sx = targetMeta?.scrollLeft ?? 0;
        const sy = targetMeta?.scrollTop ?? 0;
        ev.scrollLeft = sx;
        ev.scrollTop = sy;
        ev.nativeEvent = { contentOffset: { x: sx, y: sy } };
      } else if (evType === 'input') {
        const text = targetMeta ? targetMeta.value : String(extra ?? payload ?? '');
        if (isInputJson && 'inputType' in parsed) {
          const inputType = parsed.inputType ?? '';
          const data = parsed.data === undefined ? null : parsed.data;
          const isComposing = Boolean(parsed.isComposing);
          ev.inputType = inputType;
          ev.data = data;
          ev.isComposing = isComposing;
          ev.nativeEvent = { text, inputType, data, isComposing };
        } else {
          ev.nativeEvent = { text };
        }
      } else if (evType === 'beforeinput') {
        const inputType = parsed?.inputType ?? '';
        const data = parsed && 'data' in parsed ? parsed.data : null;
        const isComposing = Boolean(parsed?.isComposing);
        ev.inputType = inputType;
        ev.data = data;
        ev.isComposing = isComposing;
        ev.nativeEvent = { ...(parsed || {}), inputType, data, isComposing };
      } else if (isCompositionEvent) {
        const compData =
          parsed && 'data' in parsed ? String(parsed.data ?? '') : !parsed && typeof extra === 'string' ? extra : '';
        ev.data = compData;
        ev.nativeEvent = { ...(parsed || {}), data: compData };
      } else if (evType === 'change') {
        const val = isCheckbox ? Boolean(targetMeta?.checked) : targetMeta ? targetMeta.value : rawChangeVal;
        ev.nativeEvent = { value: val, checked: Boolean(targetMeta?.checked) };
      } else if (evType === 'submit') {
        ev.nativeEvent = { text: targetMeta ? targetMeta.value : String(extra ?? '') };
      } else if (evType === 'keydown' || evType === 'keyup') {
        const whichNum = parsed && typeof parsed.which === 'number' ? parsed.which : keyCodeNum;
        const isComposing = Boolean(parsed?.isComposing);
        const repeat = Boolean(parsed?.repeat);
        const shiftKey = Boolean(parsed?.shiftKey);
        const ctrlKey = Boolean(parsed?.ctrlKey);
        const altKey = Boolean(parsed?.altKey);
        const metaKey = Boolean(parsed?.metaKey);
        ev.key = keyStr;
        ev.code = codeStr;
        ev.keyCode = keyCodeNum;
        ev.which = whichNum;
        ev.isComposing = isComposing;
        ev.repeat = repeat;
        ev.shiftKey = shiftKey;
        ev.ctrlKey = ctrlKey;
        ev.altKey = altKey;
        ev.metaKey = metaKey;
        ev.nativeEvent = {
          ...(parsed || {}),
          key: keyStr,
          code: codeStr,
          keyCode: keyCodeNum,
          which: whichNum,
          isComposing,
          repeat,
          shiftKey,
          ctrlKey,
          altKey,
          metaKey,
        };
      } else if (
        evType === 'pointerdown' ||
        evType === 'pointermove' ||
        evType === 'pointerup' ||
        evType === 'pointercancel'
      ) {
        if (parsed) Object.assign(ev, parsed);
        ev.type = evType;
        ev.target = targetEl;
        ev.currentTarget = targetEl;
        ev.timeStamp = timeStamp;
        ev.nativeEvent = parsed || {};
      } else if (evType === 'toggle' || (evType === 'dismiss' && !isDialogDismiss)) {
        ev.newState = toggleNewState;
        ev.oldState = toggleOldState;
        ev.nativeEvent = { ...(parsed || {}), newState: toggleNewState, oldState: toggleOldState };
      } else if (evType === 'error') {
        ev.nativeEvent = { error: String(extra ?? '') };
      } else if (evType === 'animationend') {
        ev.animationName = extra ?? '';
        ev.nativeEvent = { animationName: extra ?? '' };
      } else if (evType === 'transitionend') {
        ev.propertyName = extra ?? '';
        ev.nativeEvent = { propertyName: extra ?? '' };
      } else {
        ev.type = rawType || evType;
        ev.detail = parsed ?? (extra !== undefined ? extra : null);
        ev.nativeEvent = parsed ?? { payload: extra !== undefined ? extra : payload };
      }

      if (evType === 'scroll' || evType === 'pointermove') {
        currentUpdatePriority = ContinuousEventPriority;
      } else if (evType === 'load' || evType === 'error' || evType === 'animationend' || evType === 'transitionend') {
        currentUpdatePriority = DefaultEventPriority;
      } else {
        currentUpdatePriority = DiscreteEventPriority;
      }

      let handled = false;
      let immediateStopped = false;
      ev.stopImmediatePropagation = () => {
        propagationStopped = true;
        immediateStopped = true;
      };
      const invokeRefListeners = (curMeta, capture) => {
        if (!curMeta?.refListeners || immediateStopped) return;
        const suffix = capture ? 'capture' : '';
        const keys =
          evType === 'press' || evType === 'click' ? ['click' + suffix, 'press' + suffix] : [evType + suffix];
        for (let k = 0; k < keys.length; k++) {
          const set = curMeta.refListeners.get(keys[k]);
          if (!set) continue;
          for (const fn of [...set]) {
            if (immediateStopped) break;
            if (typeof fn === 'function') fn.call(ev.currentTarget, ev);
            else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(ev);
            handled = true;
          }
        }
      };
      const invokeCaptureOnEntry = (entry) => {
        if (evType === 'input' && entry.onInputCapture) {
          entry.onInputCapture(ev);
          handled = true;
        } else if (evType === 'beforeinput' && entry.onBeforeInputCapture) {
          entry.onBeforeInputCapture(ev);
          handled = true;
        } else if (evType === 'keydown' && entry.onKeyDownCapture) {
          entry.onKeyDownCapture(ev);
          handled = true;
        } else if (evType === 'keyup' && entry.onKeyUpCapture) {
          entry.onKeyUpCapture(ev);
          handled = true;
        } else if (evType === 'compositionstart' && entry.onCompositionStartCapture) {
          entry.onCompositionStartCapture(ev);
          handled = true;
        } else if (evType === 'compositionupdate' && entry.onCompositionUpdateCapture) {
          entry.onCompositionUpdateCapture(ev);
          handled = true;
        } else if (evType === 'compositionend' && entry.onCompositionEndCapture) {
          entry.onCompositionEndCapture(ev);
          handled = true;
        }
      };

      const invokeOnEntry = (entry) => {
        if (evType === 'press' || evType === 'click') {
          if (entry.onPress) {
            entry.onPress(ev);
            handled = true;
          }
        } else if (evType === 'scroll') {
          if (entry.onScroll) {
            entry.onScroll(ev);
            handled = true;
          }
        } else if (evType === 'input') {
          if (entry.onChangeText) {
            entry.onChangeText(targetMeta ? targetMeta.value : String(extra ?? payload ?? ''));
            handled = true;
          }
          if (entry.onInput) {
            entry.onInput(ev);
            handled = true;
          }
          if (!isCheckbox && entry.onChange) {
            entry.onChange(ev);
            if (targetMeta) targetMeta.lastChangeDispatchedValue = targetMeta.value;
            handled = true;
          }
        } else if (evType === 'beforeinput') {
          if (entry.onBeforeInput) {
            entry.onBeforeInput(ev);
            handled = true;
          }
        } else if (evType === 'compositionstart') {
          if (entry.onCompositionStart) {
            entry.onCompositionStart(ev);
            handled = true;
          }
        } else if (evType === 'compositionupdate') {
          if (entry.onCompositionUpdate) {
            entry.onCompositionUpdate(ev);
            handled = true;
          }
        } else if (evType === 'compositionend') {
          if (entry.onCompositionEnd) {
            entry.onCompositionEnd(ev);
            handled = true;
          }
        } else if (evType === 'change') {
          if (entry.onValueChange) {
            const v =
              typeof rawChangeVal === 'number'
                ? rawChangeVal !== 0
                : isCheckbox
                  ? Boolean(targetMeta?.checked)
                  : rawChangeVal;
            entry.onValueChange(v);
            handled = true;
          }
          if (entry.onChange) {
            if (isCheckbox || !targetMeta || targetMeta.lastChangeDispatchedValue !== targetMeta.value) {
              entry.onChange(ev);
              if (targetMeta) targetMeta.lastChangeDispatchedValue = targetMeta.value;
            }
            handled = true;
          }
        } else if (evType === 'focus') {
          if (entry.onFocus) {
            entry.onFocus(ev);
            handled = true;
          }
        } else if (evType === 'blur') {
          if (entry.onBlur) {
            entry.onBlur(ev);
            handled = true;
          }
        } else if (evType === 'keydown') {
          if (entry.onKeyDown) {
            entry.onKeyDown(ev);
            handled = true;
          }
        } else if (evType === 'keyup') {
          if (entry.onKeyUp) {
            entry.onKeyUp(ev);
            handled = true;
          }
        } else if (evType === 'submit') {
          if (entry.onSubmit) {
            entry.onSubmit(ev);
            handled = true;
          }
        } else if (evType === 'pointerdown') {
          if (entry.onPointerDown) {
            entry.onPointerDown(ev);
            handled = true;
          }
        } else if (evType === 'pointermove') {
          if (entry.onPointerMove) {
            entry.onPointerMove(ev);
            handled = true;
          }
        } else if (evType === 'pointerup') {
          if (entry.onPointerUp) {
            entry.onPointerUp(ev);
            handled = true;
          }
        } else if (evType === 'pointercancel') {
          if (entry.onPointerCancel) {
            entry.onPointerCancel(ev);
            handled = true;
          }
        } else if (evType === 'toggle') {
          if (entry.onToggle) {
            entry.onToggle(ev);
            handled = true;
          }
        } else if (evType === 'close') {
          if (entry.onClose) {
            entry.onClose(ev);
            handled = true;
          }
        } else if (evType === 'cancel') {
          if (entry.onCancel) {
            entry.onCancel(ev);
            handled = true;
          }
        } else if (evType === 'dismiss') {
          if (isDialogDismiss) {
            if (entry.onClose) {
              entry.onClose(ev);
              handled = true;
            }
          } else if (isPopoverDismiss) {
            if (entry.onToggle) {
              entry.onToggle(ev);
              handled = true;
            }
          } else {
            if (entry.onRequestClose) {
              entry.onRequestClose(ev);
              handled = true;
            }
            if (entry.onClose) {
              entry.onClose(ev);
              handled = true;
            }
          }
        } else if (evType === 'load') {
          if (entry.onLoad) {
            entry.onLoad(ev);
            handled = true;
          } else if (entry.onCustomEvent) {
            ev.detail = parsed ?? (extra !== undefined ? extra : null);
            entry.onCustomEvent(ev);
            handled = true;
          }
        } else if (evType === 'error') {
          if (entry.onError) {
            entry.onError(ev);
            handled = true;
          } else if (entry.onCustomEvent) {
            ev.detail = parsed ?? (extra !== undefined ? extra : null);
            entry.onCustomEvent(ev);
            handled = true;
          }
        } else if (evType === 'animationend') {
          if (entry.onAnimationEnd) {
            entry.onAnimationEnd(ev);
            handled = true;
          }
        } else if (evType === 'transitionend') {
          if (entry.onTransitionEnd) {
            entry.onTransitionEnd(ev);
            handled = true;
          }
        } else if (entry.onCustomEvent) {
          entry.onCustomEvent(ev);
          handled = true;
        }
      };

      try {
        flushSyncWorkCompat(() => {
          if (path.length > 0) {
            // Capture phase (ancestors top-down)
            for (let i = path.length - 1; i >= 1; i--) {
              if (propagationStopped) break;
              const cur = path[i];
              const curMeta = metaByHandle.get(cur);
              const curKey = curMeta?.key;
              const entry = curKey !== undefined ? handlersByKey.get(curKey) : undefined;
              const hasRef = Boolean(curMeta?.refListeners);
              if (!entry && !hasRef) continue;
              ev.currentTarget = getDomElement(cur);
              ev.eventPhase = 1;
              if (entry) invokeCaptureOnEntry(entry);
              if (hasRef) invokeRefListeners(curMeta, true);
            }
            // Target & Bubble phases (bottom-up)
            for (let i = 0; i < path.length; i++) {
              if (propagationStopped) break;
              const cur = path[i];
              const curMeta = metaByHandle.get(cur);
              const curKey = curMeta?.key;
              const entry = curKey !== undefined ? handlersByKey.get(curKey) : undefined;
              const hasRef = Boolean(curMeta?.refListeners);
              if (!entry && !hasRef) continue;
              ev.currentTarget = getDomElement(cur);
              ev.eventPhase = i === 0 ? 2 : 3;
              if (i === 0) {
                if (entry) invokeCaptureOnEntry(entry);
                if (hasRef) invokeRefListeners(curMeta, true);
              }
              if (!propagationStopped) {
                if (entry) invokeOnEntry(entry);
                if (hasRef) invokeRefListeners(curMeta, false);
              }
            }
          } else if (directEntry) {
            invokeCaptureOnEntry(directEntry);
            if (!propagationStopped) invokeOnEntry(directEntry);
          }
        });
      } finally {
        ev.currentTarget = null;
        ev.eventPhase = 0;
      }

      return (handled ? 1 : 0) | (defaultPrevented ? 2 : 0);
    } finally {
      currentUpdatePriority = prevPriority;
    }
  }

  return {
    createRoot,
    hydrateRoot,
    dispatch,
    flushLayoutListeners,
    reconciler,
    getActiveHandlerCount: () => handlersByKey.size,
  };
}

let defaultRenderer = null;

export function getDefaultRenderer() {
  if (!defaultRenderer) {
    defaultRenderer = createRenderer();
    globalThis.__bnDispatch = (key, type, payload, extra) => defaultRenderer.dispatch(key, type, payload, extra);
  }
  return defaultRenderer;
}

export function hydrateRoot(element, options) {
  return getDefaultRenderer().hydrateRoot(element, options);
}

export function createRoot(options) {
  return getDefaultRenderer().createRoot(options);
}

export function mount(App, props = {}, options = {}) {
  return hydrateRoot(React.createElement(App, props), options);
}
