// Pure constants, prop/text/buffer normalization helpers, and hydration strategy validation.

import {
  HANDLER_ANIMATION,
  HANDLER_BLUR,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_LOAD,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_SUBMIT,
  HANDLER_TRANSITION,
} from '@bake-native/core/host';

export const NO_CONTEXT = Object.freeze({});

export const PASSTHROUGH_ATTRS = [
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

export const PASSTHROUGH_ATTR_SET = new Set(PASSTHROUGH_ATTRS);

export const BUBBLING_EVENTS = new Set([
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

export const REF_EVENT_MASK = {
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

export function isFlatTextChildren(children) {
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

export function extractTextContent(children) {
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

export function toFloat32Array(points) {
  if (points instanceof Float32Array) return points;
  if (Array.isArray(points) || ArrayBuffer.isView(points)) return new Float32Array(points);
  throw new Error('Invalid float buffer prop: expected Float32Array or number[]');
}

export function float32Equal(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function resolveImageSource(props) {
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
