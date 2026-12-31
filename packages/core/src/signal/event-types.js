// Which events a node can hear, the handler bit each asks a host for, and which of them bubble.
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
  HANDLER_PARENT_LAYOUT,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_PRESS_STATE,
  HANDLER_SCROLL,
  HANDLER_SUBMIT,
  HANDLER_TRANSITION,
  HANDLER_WHEEL,
} from './style-keys.js';

/** The details of an event: an object of the host, or the JSON of one in its text. */
export function eventDetails(extra, text) {
  if (extra !== null && typeof extra === 'object') return extra;
  if (text[0] !== '{' && text[0] !== '[') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const MEDIA_EVENTS = new Set(['loadedmetadata', 'play', 'pause', 'timeupdate', 'ended', 'error']);

export const SCROLL_EVENTS = new Set(['scroll', 'scrollbegindrag', 'scrollenddrag', 'momentumscrollend']);

export const EVENT_TO_MASK = {
  click: HANDLER_PRESS,
  press: HANDLER_PRESS,
  dblclick: HANDLER_PRESS,
  itempress: HANDLER_PRESS,
  tabselect: HANDLER_CHANGE,
  scroll: HANDLER_SCROLL,
  visibleitemschange: HANDLER_SCROLL,
  scrollbegindrag: HANDLER_SCROLL,
  scrollenddrag: HANDLER_SCROLL,
  momentumscrollend: HANDLER_SCROLL,
  bind: HANDLER_SCROLL,
  unbind: HANDLER_SCROLL,
  input: HANDLER_INPUT,
  beforeinput: HANDLER_INPUT | HANDLER_KEY,
  compositionstart: HANDLER_INPUT | HANDLER_KEY,
  compositionupdate: HANDLER_INPUT | HANDLER_KEY,
  compositionend: HANDLER_INPUT | HANDLER_KEY,
  textchange: HANDLER_INPUT,
  change: HANDLER_CHANGE,
  isonchange: HANDLER_CHANGE,
  valuechange: HANDLER_CHANGE,
  selectionchange: HANDLER_CHANGE,
  focus: HANDLER_FOCUS,
  focusin: HANDLER_FOCUS,
  blur: HANDLER_BLUR,
  focusout: HANDLER_BLUR,
  keydown: HANDLER_KEY,
  keyup: HANDLER_KEY,
  pressin: HANDLER_PRESS_STATE,
  pressout: HANDLER_PRESS_STATE,
  pointerdown: HANDLER_POINTER,
  pointermove: HANDLER_POINTER,
  pointerup: HANDLER_POINTER,
  pointercancel: HANDLER_POINTER,
  pointerenter: HANDLER_POINTER,
  pointerleave: HANDLER_POINTER,
  pointerover: HANDLER_POINTER,
  pointerout: HANDLER_POINTER,
  wheel: HANDLER_WHEEL,
  submit: HANDLER_SUBMIT,
  layout: HANDLER_LAYOUT,
  parentlayout: HANDLER_PARENT_LAYOUT,
  load: HANDLER_LOAD,
  loadedmetadata: HANDLER_LOAD,
  play: HANDLER_LOAD,
  pause: HANDLER_LOAD,
  timeupdate: HANDLER_LOAD,
  ended: HANDLER_LOAD,
  error: HANDLER_LOAD,
  animationend: HANDLER_ANIMATION,
  transitionend: HANDLER_TRANSITION,
  requestclose: HANDLER_DISMISS,
  close: HANDLER_DISMISS,
  cancel: HANDLER_DISMISS,
  dismiss: HANDLER_DISMISS,
  toggle: HANDLER_DISMISS,
};

export const BUBBLING_EVENTS = new Set([
  'click',
  'press',
  'dblclick',
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'pointerover',
  'pointerout',
  'wheel',
  'keydown',
  'keyup',
  'beforeinput',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'focus',
  'blur',
  'focusin',
  'focusout',
  'input',
  'change',
  'submit',
]);
