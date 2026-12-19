// The native document's `pointerdown` listeners (document.addEventListener('pointerdown', fn,
// { capture }) through visibility.js). The Signal driver dispatches them as the stage above the
// root: the document's capture listeners run before the root's, its bubble listeners after the
// root's, with `currentTarget` the document. While any are registered the root takes
// HANDLER_POINTER, so a host sends a press anywhere on the page to it (the nearest node with
// pointer handlers, as for any element).

import { NativeListenerList } from './native-listeners.js';

let listeners;
let documentObject = null;
const watchers = new Set();

const notify = () => {
  for (const watch of [...watchers]) watch();
};

/** The object the listeners see as `currentTarget` (visibility.js's document). */
export function setPointerDocument(doc) {
  documentObject = doc;
}

export function addDocumentPointerDown(fn, capture, options) {
  listeners ??= new NativeListenerList(notify);
  if (listeners.add(fn, options, capture) && listeners.size === 1) notify();
}

export function removeDocumentPointerDown(fn, capture) {
  listeners?.remove(fn, capture);
}

export function hasDocumentPointerDown() {
  return !!listeners?.size;
}

/** `watch` runs when the document gains its first pointerdown listener or loses its last. */
export function watchDocumentPointerDown(watch) {
  watchers.add(watch);
  return () => watchers.delete(watch);
}

/** Runs the document's capture (`capture`) or bubble listeners for `event`, a pointerdown on
 *  the way down to or up from the root. A listener added during the stage waits for the next
 *  press; one removed does not run. Stops at `stopImmediatePropagation` (`event.__immediate`). */
export function dispatchDocumentPointerDown(event, capture) {
  if (!listeners?.size) return false;
  const stage = [...listeners].filter((l) => l.capture === capture);
  if (stage.length === 0) return false;
  event.currentTarget = documentObject;
  event.eventPhase = capture ? 1 : 3;
  for (const l of stage) {
    if (event.__immediate) break;
    l.call(documentObject, event);
  }
  return true;
}
