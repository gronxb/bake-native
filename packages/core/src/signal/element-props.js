// The state that a host report writes on an element object (`event.target`) before the handlers read it.
import { TAG_ID } from './style-keys.js';

function hasProtoSetter(obj, prop) {
  let cur = obj ? Object.getPrototypeOf(obj) : null;
  while (cur) {
    const desc = Object.getOwnPropertyDescriptor(cur, prop);
    if (desc) return typeof desc.set === 'function';
    cur = Object.getPrototypeOf(cur);
  }
  return false;
}

export function syncTargetValue(obj, val) {
  if (!obj || hasProtoSetter(obj, 'value')) return;
  setWritableProp(obj, 'value', val);
}

export function setWritableProp(obj, prop, val) {
  if (!obj) return;
  let cur = obj;
  while (cur) {
    const desc = Object.getOwnPropertyDescriptor(cur, prop);
    if (desc) {
      if (desc.writable || typeof desc.set === 'function') {
        obj[prop] = val;
      }
      return;
    }
    cur = Object.getPrototypeOf(cur);
  }
  obj[prop] = val;
}

/**
 * HTML: the size of a loaded file belongs to the image element, not to its `load` event, and an image that
 * failed has the size 0. Returns the payload of the event without the size.
 */
export function syncNaturalSize(kind, type, payload, targetEl) {
  if (kind !== TAG_ID.Image || (type !== 'load' && type !== 'error')) return payload;
  const { naturalWidth = 0, naturalHeight = 0, ...rest } = payload;
  const loaded = type === 'load';
  setWritableProp(targetEl, 'naturalWidth', loaded ? naturalWidth : 0);
  setWritableProp(targetEl, 'naturalHeight', loaded ? naturalHeight : 0);
  return rest;
}
