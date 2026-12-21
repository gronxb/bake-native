import { dispatchSwiftUiEvent } from './swift-ui.js';
import { flushNodeLayoutListeners } from './layout-events.js';
import {
  TAG_ID,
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
  HANDLER_WHEEL,
} from './style-keys.js';
import { dispatchDocumentPointerDown, hasDocumentPointerDown } from '../document-pointer.js';
import { syncDimensions } from '../platform.js';
import {
  isCheckableRec,
  isTextFieldRec,
  isToggleableRec,
  planLabelCheckableActivation,
  resolveCheckableClickState,
  restoreControlledCheckable,
  restoreControlledTextInput,
  revertCheckableClick,
  syncUncontrolledCheckableChange,
} from './input-props.js';
import {
  findAutoFocus,
  findFirstFocusable,
  isAriaModalActive as isRecAriaModalActive,
  isDisabledRec,
  isFocusableRec,
  isRecConnectedToRoot,
  labelControl as findLabelControl,
} from './focus-tree.js';

export const MEDIA_EVENTS = new Set(['loadedmetadata', 'play', 'pause', 'timeupdate', 'ended', 'error']);

export const EVENT_TO_MASK = {
  click: HANDLER_PRESS,
  press: HANDLER_PRESS,
  dblclick: HANDLER_PRESS,
  itempress: HANDLER_PRESS,
  tabselect: HANDLER_CHANGE,
  scroll: HANDLER_SCROLL,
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
  load: HANDLER_LOAD,
  loadedmetadata: HANDLER_LOAD,
  play: HANDLER_LOAD,
  pause: HANDLER_LOAD,
  timeupdate: HANDLER_LOAD,
  ended: HANDLER_LOAD,
  error: HANDLER_LOAD,
  animationend: HANDLER_ANIMATION,
  transitionend: HANDLER_TRANSITION,
  close: HANDLER_DISMISS,
  cancel: HANDLER_DISMISS,
  dismiss: HANDLER_DISMISS,
  toggle: HANDLER_DISMISS,
};
const BUBBLING_EVENTS = new Set([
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

// Sessions sharing a runtime can detach in any order. Keep other renderers' hooks intact.
const viewportHooks = new WeakMap();

function installViewportHook(previous) {
  const listeners = new Set();
  const hook = (...args) => {
    if (typeof previous === 'function') {
      try {
        previous(...args);
      } catch {}
    }
    let failure;
    for (const flush of listeners) {
      try {
        flush();
      } catch (error) {
        failure = error;
      }
    }
    if (failure) throw failure;
  };
  const group = { previous, listeners, hook };
  viewportHooks.set(hook, group);
  globalThis.__bnOnViewportChange = hook;
  return group;
}

function watchViewportChange(listener) {
  const current = typeof globalThis.__bnOnViewportChange === 'function' ? globalThis.__bnOnViewportChange : undefined;
  const { previous, listeners, hook } = viewportHooks.get(current) ?? installViewportHook(current);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && globalThis.__bnOnViewportChange === hook) globalThis.__bnOnViewportChange = previous;
  };
}

export function createEventDispatcher(bn, nodes, byKey, rootRec, scheduleDirectCommit, scheduleAfterCommit) {
  const layoutListeners = new Set();
  const capturedPointers = new Map(); // pointerId -> rendererId
  const ariaModalNodes = new Set(); // recs with aria-modal="true"
  const pendingAutoFocus = [];
  const activeAriaModals = new Map(); // currently open/connected aria-modal rec -> prevFocusId
  const closeStack = [];
  let reportedCloseTargets = false;
  let externalRefListenerRunner = null;
  let boundMediaApi = null;
  let boundRoot = null;
  let boundElementFn = null;
  let activeElementId = null;
  // Last node whose JS focus/blur handlers were told it has focus (mirrors GPUI's focus_report).
  let reportedFocusedId = null;
  // Like Chromium, show programmatic focus until the first pointer interaction.
  let focusVisible = true;
  // Told each time a focus or blur from the host moves activeElementId (setFocusChangeListener).
  let focusChangeListener = null;
  let postBatchFlushPending = false;
  let eventScopeDepth = 0;
  let disposed = false;

  // Tracks active root.eventScope('discrete', ...) frames including post-handler commit/layout flushes
  // so mobile synthetic focus()/blur() invoked from layout effects defers instead of re-entering.
  function runInEventScope(root, fn) {
    if (!root?.eventScope) {
      fn();
      return;
    }
    eventScopeDepth += 1;
    try {
      root.eventScope('discrete', fn);
    } finally {
      eventScopeDepth -= 1;
    }
  }

  let committedFocus;
  function schedulePostBatchFlush(focusKey) {
    if (focusKey != null) committedFocus = byKey.get(focusKey);
    if (postBatchFlushPending) return;
    const needsFocus = committedFocus || ariaModalNodes.size || activeAriaModals.size || pendingAutoFocus.length;
    if (!needsFocus && !layoutListeners.size) return;
    postBatchFlushPending = true;
    scheduleAfterCommit(() => {
      if (disposed) return;
      postBatchFlushPending = false;
      if (boundRoot) flushLayoutListeners(boundRoot);
      if (!disposed) syncAriaModalFocus();
    });
  }

  const isConnectedToRoot = (rec) => isRecConnectedToRoot(rec, rootRec);
  const isAriaModalActive = (rec) => isRecAriaModalActive(rec, rootRec);
  const labelControl = (path) => findLabelControl(path, rootRec);

  function isMobileHost() {
    const platform = bn.platform ?? (typeof __bnPlatform !== 'undefined' ? __bnPlatform : undefined);
    return platform === 'ios' || platform === 'android';
  }

  function focusNode(id, committed = false) {
    const rec = nodes.get(id);
    const moved = activeElementId !== id;
    activeElementId = id;
    if (!committed && rec?.handle && typeof bn.focus === 'function') bn.focus(rec.handle, focusVisible);
    // Not every host echoes a focus event (macOS / Windows do not): say it here.
    if (moved) focusChangeListener?.(id);
  }

  function emitMobileFocus(id) {
    if (disposed || !boundRoot || !boundElementFn) return;
    const rec = nodes.get(id);
    if (reportedFocusedId != null && reportedFocusedId !== id) emitMobileBlur(reportedFocusedId);
    if (activeElementId !== id || reportedFocusedId === id || !isConnectedToRoot(rec)) return;
    if (!isDisabledRec(rec) && !isTextFieldRec(rec)) {
      dispatchSyntheticEvent(boundRoot, boundElementFn, rec, 'focus');
    }
  }

  function emitMobileBlur(id) {
    if (disposed || !boundRoot || !boundElementFn) return;
    if (activeElementId === id || reportedFocusedId !== id) return;
    const rec = nodes.get(id);
    if (rec && !rec.destroyed && !isTextFieldRec(rec)) {
      dispatchSyntheticEvent(boundRoot, boundElementFn, rec, 'blur');
    }
  }

  function hasLiveCloseTargets() {
    for (let i = closeStack.length - 1; i >= 0; i--) {
      const entry = closeStack[i];
      if (entry.kind === 'back') return true;
      const rec = nodes.get(entry.id);
      if (!rec || rec.destroyed) continue;
      if (entry.kind === 'overlay' && rec.parent && rec.modalOpen) return true;
    }
    return false;
  }

  function syncCloseTargets() {
    const hasTargets = !disposed && hasLiveCloseTargets();
    if (hasTargets === reportedCloseTargets) return;
    reportedCloseTargets = hasTargets;
    const platform = bn.platform ?? (typeof __bnPlatform !== 'undefined' ? __bnPlatform : undefined);
    if (platform === 'android' && typeof bn.invokeModule === 'function') {
      try {
        bn.invokeModule('BakeCloseRequest', 'setHasTargets', [hasTargets]);
      } catch {
        // Older Android hosts without BakeCloseRequest rely on KEYCODE_BACK on API <= 35.
      }
    }
  }

  function removeCloseEntry(entry) {
    if (!entry) return;
    const idx = closeStack.indexOf(entry);
    if (idx >= 0) {
      closeStack.splice(idx, 1);
      syncCloseTargets();
      return;
    }
    if (entry.kind && entry.id != null) {
      for (let i = closeStack.length - 1; i >= 0; i--) {
        if (closeStack[i].kind === entry.kind && closeStack[i].id === entry.id) {
          closeStack.splice(i, 1);
        }
      }
    }
    syncCloseTargets();
  }

  function removeCloseForNode(id) {
    for (let i = closeStack.length - 1; i >= 0; i--) {
      const e = closeStack[i];
      if (e.kind === 'overlay' && e.id === id) {
        closeStack.splice(i, 1);
      }
    }
    syncCloseTargets();
  }

  function dispatchSyntheticEvent(root, elementFn, targetRec, type, extraProps = null) {
    if (!targetRec || targetRec.destroyed) return null;
    const effElementFn = typeof elementFn === 'function' ? elementFn : (id) => ({ id });
    const targetEl = effElementFn(targetRec.id);
    const matchTypes = [type];
    if (type === 'focus') {
      matchTypes.push('focusin');
      reportedFocusedId = targetRec.id;
    }
    if (type === 'blur') {
      matchTypes.push('focusout');
      if (reportedFocusedId === targetRec.id) reportedFocusedId = null;
    }
    let stopped = false;
    let immediate = false;
    let prevented = false;
    const cancelable = extraProps?.cancelable !== undefined ? Boolean(extraProps.cancelable) : true;
    const event = {
      type,
      target: targetEl,
      currentTarget: targetEl,
      cancelable,
      eventPhase: 2,
      timeStamp: Date.now(),
      ...(extraProps || null),
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        if (event.cancelable !== false) prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
        immediate = true;
        event.__immediate = true;
      },
      persist() {},
      nativeEvent: null,
    };
    event.nativeEvent = event;

    const path = [targetRec];
    if (BUBBLING_EVENTS.has(type)) {
      let cur = targetRec.parent;
      while (cur) {
        path.push(cur);
        cur = cur.parent;
      }
    }

    const invokeListenersPhase = (rec, phaseSuffix, fired) => {
      if (!rec.listeners || !root) return;
      for (let t = 0; t < matchTypes.length; t++) {
        if (immediate) break;
        const set = rec.listeners.get(matchTypes[t] + phaseSuffix);
        if (!set) continue;
        for (const lid of [...set]) {
          if (immediate) break;
          if (fired.has(lid)) continue;
          fired.add(lid);
          root.dispatchEvent(lid, event);
        }
      }
    };

    const invokeRefPhase = (rec, phaseSuffix) => {
      const invokedKeys = new Set();
      for (let t = 0; t < matchTypes.length; t++) {
        if (immediate) break;
        const keyName = matchTypes[t] + phaseSuffix;
        if (invokedKeys.has(keyName)) continue;
        invokedKeys.add(keyName);
        if (rec.refListeners) {
          const set = rec.refListeners.get(keyName);
          if (set) {
            for (const fn of [...set]) {
              if (immediate) break;
              if (typeof fn === 'function') fn.call(event.currentTarget, event);
              else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(event);
            }
          }
        }
        if (externalRefListenerRunner && !immediate) {
          externalRefListenerRunner(rec.id, keyName, event);
        }
      }
    };

    const run = () => {
      for (let p = path.length - 1; p >= 1; p--) {
        if (stopped || immediate) break;
        const rec = path[p];
        event.currentTarget = effElementFn(rec.id);
        event.eventPhase = 1;
        const fired = new Set();
        invokeListenersPhase(rec, 'capture', fired);
        if (!immediate) invokeRefPhase(rec, 'capture');
      }
      for (let p = 0; p < path.length; p++) {
        if (stopped || immediate) break;
        const rec = path[p];
        event.currentTarget = effElementFn(rec.id);
        event.eventPhase = p === 0 ? 2 : 3;
        const fired = new Set();
        if (p === 0) {
          invokeListenersPhase(rec, 'capture', fired);
          if (!immediate) invokeRefPhase(rec, 'capture');
        }
        if (!immediate) invokeListenersPhase(rec, '', fired);
        if (!immediate) invokeRefPhase(rec, '');
      }
    };

    try {
      runInEventScope(root, run);
    } finally {
      event.currentTarget = null;
      event.eventPhase = 0;
    }
    return event;
  }

  // The pointer boundary (Pointer Events 3, as Chromium's BoundaryEventDispatcher sends it): per
  // pointerId, the node the host last reported under the pointer (`host`: the nearest node with
  // pointer handlers, which holds every node that listens for a boundary event above the hit) and
  // the chain of nodes the boundary events last entered (`chain`, target first; a capturing node
  // overrides `host`). The chain is kept as entered, so a node removed from under the pointer is
  // left from the ancestors still in the tree, and never itself sent an event.
  const pointerBoundaries = new Map(); // pointerId -> { host: rec | null, chain: rec[] }

  // Moves the pointer's boundary to `nextRec` (null: over no node): pointerout on the node it
  // leaves, pointerleave on it and its ancestors up to the common one (target first), pointerover
  // on the new node, then pointerenter from the common ancestor down to it (ancestors first).
  // Nothing fires while the pointer stays over the same node.
  function movePointerBoundary(root, elementFn, pointerId, nextRec, payload) {
    let entry = pointerBoundaries.get(pointerId);
    if (!entry) pointerBoundaries.set(pointerId, (entry = { host: null, chain: [] }));
    const prevChain = entry.chain.filter(isConnectedToRoot);
    const prev = prevChain.length > 0 && prevChain[0] === entry.chain[0] ? prevChain[0] : null;
    const next = nextRec && isConnectedToRoot(nextRec) ? nextRec : null;
    const nextChain = [];
    for (let cur = next; cur; cur = cur.parent) nextChain.push(cur);
    entry.chain = nextChain;
    if (prev === next && prevChain.length === entry.chain.length) return;
    const inNext = new Set(nextChain);
    const left = [];
    let common = null;
    for (const rec of prevChain) {
      if (inNext.has(rec)) {
        common = rec;
        break;
      }
      left.push(rec);
    }
    const entered = [];
    for (const rec of nextChain) {
      if (rec === common) break;
      entered.push(rec);
    }
    const fx = typeof elementFn === 'function' ? elementFn : (id) => ({ id });
    const base = { ...payload, pointerId, isPrimary: payload.isPrimary ?? true };
    const send = (rec, type, related) =>
      dispatchSyntheticEvent(root, elementFn, rec, type, {
        ...base,
        bubbles: type === 'pointerover' || type === 'pointerout',
        cancelable: type === 'pointerover' || type === 'pointerout',
        relatedTarget: related ? fx(related.id) : null,
      });
    if (prev && prev !== next) send(prev, 'pointerout', next);
    for (const rec of left) send(rec, 'pointerleave', next);
    if (next && next !== prev) send(next, 'pointerover', prev);
    for (let i = entered.length - 1; i >= 0; i--) send(entered[i], 'pointerenter', prev);
  }

  // After a pointerup or pointercancel (capture released): a hovering pointer's boundary goes back
  // to the node under it, a touch, which has no hover, leaves.
  function liftPointerBoundary(root, elementFn, payload) {
    const pid = payload.pointerId;
    const touch = payload.pointerType === 'touch';
    movePointerBoundary(root, elementFn, pid, touch ? null : (pointerBoundaries.get(pid)?.host ?? null), payload);
    if (touch) pointerBoundaries.delete(pid);
  }

  // The node the boundary follows for a pointer the host reports over `hostRec`: the capturing
  // node while one holds the pointer (Pointer Events 3, 4.1.3.3), else the host's node.
  function boundaryTarget(pointerId, hostRec) {
    const capId = capturedPointers.get(pointerId);
    const capRec = capId != null ? nodes.get(capId) : null;
    return capRec && !capRec.destroyed ? capRec : hostRec;
  }

  function syncAriaModalFocus() {
    const committed = committedFocus;
    committedFocus = undefined;
    let restoreFocusId = null;
    for (const [modalRec, prevId] of activeAriaModals) {
      if (isAriaModalActive(modalRec)) continue;
      activeAriaModals.delete(modalRec);
      restoreFocusId = modalRec.prevFocusId ?? prevId;
    }
    let openedModal = null;
    for (const modalRec of ariaModalNodes) {
      if (activeAriaModals.has(modalRec) || !isAriaModalActive(modalRec)) continue;
      modalRec.prevFocusId = activeElementId;
      activeAriaModals.set(modalRec, activeElementId);
      openedModal = modalRec;
    }
    // Consume mount requests once, after the value and listeners have committed.
    const field = findAutoFocus(pendingAutoFocus, openedModal ?? rootRec);
    pendingAutoFocus.length = 0;
    if (field) {
      if (activeElementId !== field.id) focusNode(field.id);
      return;
    }
    // The core already moved focus. GPUI and native fields report the move themselves.
    if (committed && isConnectedToRoot(committed)) {
      if (!isMobileHost() || isTextFieldRec(committed)) return;
      focusNode(committed.id, true);
      return emitMobileFocus(committed.id);
    }
    // A native sheet restores focus on close but leaves the keyboard down until a tap.
    if (openedModal?.isSheet) return;
    const target = openedModal ? findFirstFocusable(openedModal) : nodes.get(restoreFocusId);
    if (target && isConnectedToRoot(target) && target.id !== activeElementId) {
      focusNode(target.id);
      dispatchSyntheticEvent(boundRoot, boundElementFn, target, 'focus');
    }
  }

  function flushLayoutListeners(root) {
    flushNodeLayoutListeners({ bn, layoutListeners, root, boundElementFn, isDisposed: () => disposed });
  }

  const unwatchViewport = watchViewportChange(() => {
    if (boundRoot) flushLayoutListeners(boundRoot);
  });

  function hasProtoSetter(obj, prop) {
    let cur = obj ? Object.getPrototypeOf(obj) : null;
    while (cur) {
      const desc = Object.getOwnPropertyDescriptor(cur, prop);
      if (desc) return typeof desc.set === 'function';
      cur = Object.getPrototypeOf(cur);
    }
    return false;
  }

  function syncTargetValue(obj, val) {
    if (!obj || hasProtoSetter(obj, 'value')) return;
    setWritableProp(obj, 'value', val);
  }

  function setWritableProp(obj, prop, val) {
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

  function dispatchFromNative(root, elementFn, closeRequestFn, key, rawType, payload, extra, mediaApiArg) {
    if (disposed) return 0;
    if (root) boundRoot = root;
    if (typeof elementFn === 'function') boundElementFn = elementFn;
    const type = String(rawType || '').toLowerCase();
    if (type === 'keydown') focusVisible = true;
    if (type === 'pointerdown') focusVisible = false;
    // bake_jsi_dispatch_event passes (key, type, numericPayload, extraString).
    // Normalize so both (numericPayload, extraString) and (stringPayload, numericExtra) work!
    const strPayload = typeof extra === 'string' ? extra : typeof payload === 'string' ? payload : '';
    const numPayload = typeof payload === 'number' ? payload : typeof extra === 'number' ? extra : 0;

    // Global close request (e.g. Escape / Android Back) — unified LIFO closeStack
    if (type === 'closerequest' || (type === 'dismiss' && key === 0)) {
      let handledClose = false;
      const runClose = () => {
        while (closeStack.length > 0) {
          const top = closeStack[closeStack.length - 1];
          if (top.kind === 'back') {
            handledClose = top.onRequestClose();
            return;
          }
          if (top.kind === 'overlay') {
            // React Native's Modal: the request goes to onRequestClose (React's `requestclose`,
            // Octane's `close`) and the modal stays on the stack until the app hides it.
            const rec = nodes.get(top.id);
            if (!rec || rec.destroyed || !rec.parent || !rec.modalOpen) {
              closeStack.pop();
              continue;
            }
            const type = rec.listeners?.get('requestclose')?.size ? 'requestclose' : 'close';
            dispatchSyntheticEvent(root || boundRoot, elementFn || boundElementFn, rec, type, { cancelable: false });
            handledClose = true;
            return;
          }
          closeStack.pop();
        }
        if (typeof closeRequestFn === 'function') {
          handledClose = Boolean(closeRequestFn(numPayload));
        }
      };
      try {
        runInEventScope(root, runClose);
      } finally {
        syncCloseTargets();
      }
      return handledClose ? 1 : 0;
    }

    // Host-level resize/orientation change notification re-checks layout listeners and Dimensions
    if ((type === 'resize' || type === 'layout') && key === 0) {
      if (type === 'resize') syncDimensions();
      flushLayoutListeners(root);
      return 1;
    }

    let targetRec = byKey.get(key);
    // Recycler events are target-only. Hosts without the bind-only hint may
    // send both directions even when the renderer listens to just one.
    if (type === 'bind' || type === 'unbind') {
      const listeners = targetRec?.listeners?.get(type);
      if (!listeners?.size) return 0;
      const target = elementFn(targetRec.id);
      const slot = type === 'bind' ? Math.floor(numPayload / 16777216) : numPayload;
      const event =
        type === 'bind'
          ? { type, slot, position: numPayload - slot * 16777216, target, currentTarget: target }
          : { type, slot, target, currentTarget: target };
      if (listeners.size === 1) {
        const id = listeners.values().next().value;
        runInEventScope(root, () => root.dispatchEvent(id, event));
      } else {
        const run = () => {
          for (const id of [...listeners]) root.dispatchEvent(id, event);
        };
        runInEventScope(root, run);
      }
      return 1;
    }
    let parsedPayload = null;
    if (extra !== null && typeof extra === 'object') {
      parsedPayload = extra;
    } else if (strPayload.length > 0 && (strPayload[0] === '{' || strPayload[0] === '[')) {
      try {
        parsedPayload = JSON.parse(strPayload);
      } catch {}
    }

    if (type === 'swiftui') {
      const target = nodes.get(Math.round(numPayload));
      if (!isConnectedToRoot(target)) return 0;
      return dispatchSwiftUiEvent(targetRec, target, parsedPayload, root, elementFn, externalRefListenerRunner);
    }

    // Pointer capture routing
    if (
      (type === 'pointermove' || type === 'pointerup' || type === 'pointercancel') &&
      parsedPayload?.pointerId != null
    ) {
      const capId = capturedPointers.get(parsedPayload.pointerId);
      if (capId != null) {
        const capRec = nodes.get(capId);
        if (capRec && !capRec.destroyed) targetRec = capRec;
      }
      if (type === 'pointerup' || type === 'pointercancel') {
        capturedPointers.delete(parsedPayload.pointerId);
      }
    }

    // The pointer boundary. A host with hover reports the node under the pointer as `pointerover`
    // (key 0: over none) whenever it changes; a press reports its node too, so a touch enters
    // before its pointerdown and, having no hover, leaves after its pointerup or pointercancel.
    let liftedPointer = null;
    if (type === 'pointerover' || type === 'pointerdown' || type === 'pointermove') {
      const pid = parsedPayload?.pointerId ?? 1;
      const hostRec = byKey.get(key) ?? null;
      const boundaryPayload = parsedPayload && typeof parsedPayload === 'object' ? parsedPayload : {};
      let entry = pointerBoundaries.get(pid);
      if (type !== 'pointermove' || !entry) {
        if (!entry) pointerBoundaries.set(pid, (entry = { host: null, chain: [] }));
        entry.host = hostRec;
      }
      movePointerBoundary(root, elementFn, pid, boundaryTarget(pid, entry.host), boundaryPayload);
      if (type === 'pointerover') return 1;
    } else if ((type === 'pointerup' || type === 'pointercancel') && parsedPayload?.pointerId != null) {
      liftedPointer = parsedPayload;
    }

    if (!targetRec) {
      if (liftedPointer) liftPointerBoundary(root, elementFn, liftedPointer);
      return 0;
    }
    const targetEl = elementFn(targetRec.id);

    const basePayload =
      parsedPayload && typeof parsedPayload === 'object' && !Array.isArray(parsedPayload) ? parsedPayload : {};

    // A keyboard activation has a click count of zero. A native tap can
    // arrive as a press alone when no one listens for pointer events.
    if (type === 'press') focusVisible = basePayload.detail === 0;

    // Media events: update HTMLMediaElement state before invoking listeners
    const activeMediaApi = mediaApiArg || boundMediaApi;
    if (activeMediaApi && MEDIA_EVENTS.has(type)) {
      activeMediaApi.event(targetRec.id, type, basePayload, elementFn);
    }

    // Normalize event type aliases for Octane & React handlers
    const matchTypes = [type];
    const isCustomViewEvent =
      targetRec.customTypeId >= 100 && !(type in EVENT_TO_MASK) && type !== 'press' && type !== 'click';
    let resolvedEventType = type === 'press' ? 'click' : isCustomViewEvent ? String(rawType || type) : type;
    if (targetRec.customTypeId >= 100) matchTypes.push('customevent');
    if (type === 'press') matchTypes.push('click');
    if (type === 'click') matchTypes.push('press');
    if (type === 'press' || type === 'click') {
      let f = targetRec;
      while (f && f !== rootRec) {
        if (isFocusableRec(f)) {
          activeElementId = f.id;
          break;
        }
        f = f.parent;
      }
    }
    if (type === 'focus') {
      matchTypes.push('focusin');
      reportedFocusedId = targetRec.id;
      // A tap can focus a native field without going through element.focus(). Keep
      // the style engine's :focus in sync without replaying programmatic focus.
      if (activeElementId !== targetRec.id && isTextFieldRec(targetRec)) focusNode(targetRec.id);
      else activeElementId = targetRec.id;
      if (targetEl && targetRec.lastValue !== undefined) syncTargetValue(targetEl, targetRec.lastValue);
    }
    if (type === 'focusin') {
      matchTypes.push('focus');
      reportedFocusedId = targetRec.id;
      activeElementId = targetRec.id;
    }
    if (type === 'blur') {
      matchTypes.push('focusout');
      if (reportedFocusedId === targetRec.id) reportedFocusedId = null;
      if (activeElementId === targetRec.id) activeElementId = null;
      if (targetRec.handle && isTextFieldRec(targetRec)) bn.blur?.(targetRec.handle);
      if (targetEl && targetRec.lastValue !== undefined) syncTargetValue(targetEl, targetRec.lastValue);
    }
    if (type === 'focusout') {
      matchTypes.push('blur');
      if (reportedFocusedId === targetRec.id) reportedFocusedId = null;
      if (activeElementId === targetRec.id) activeElementId = null;
    }
    if (focusChangeListener && (type === 'focus' || type === 'focusin' || type === 'blur' || type === 'focusout')) {
      focusChangeListener(activeElementId);
    }
    const isInputJson =
      type === 'input' &&
      parsedPayload !== null &&
      typeof parsedPayload === 'object' &&
      !Array.isArray(parsedPayload) &&
      'value' in parsedPayload;
    const isNumericSlider = targetRec.kind === TAG_ID.Slider;
    const inputValStr = isInputJson
      ? String(parsedPayload.value ?? '')
      : typeof extra === 'string'
        ? extra
        : typeof payload === 'string'
          ? payload
          : String(numPayload);
    const checkable = isCheckableRec(targetRec);
    const toggleable = isToggleableRec(targetRec);
    let toggleClick = null;
    if (toggleable && (type === 'press' || type === 'click')) {
      toggleClick = resolveCheckableClickState(targetRec, parsedPayload);
      targetRec.lastChecked = toggleClick.nextChecked;
      if (targetEl) {
        setWritableProp(targetEl, 'checked', toggleClick.nextChecked);
        if (checkable) syncTargetValue(targetEl, String(targetRec.props.value ?? 'on'));
      }
    }
    if (type === 'input' && !toggleable) {
      matchTypes.push('textchange', 'valuechange');
      const v = isNumericSlider && !isInputJson && strPayload === '' ? String(numPayload) : inputValStr;
      targetRec.lastValue = v;
      targetRec.controlValue = v;
      // Only where a `value` prop is tracked: the next render's diff removes what its props do not set.
      if (targetRec.attrs?.has('value')) targetRec.attrs.set('value', v);
      if (targetEl) syncTargetValue(targetEl, v);
    }
    if (type === 'beforeinput') {
      const v = typeof basePayload?.value === 'string' ? basePayload.value : (targetRec.lastValue ?? '');
      if (typeof basePayload?.value === 'string') targetRec.lastValue = v;
      if (targetEl) syncTargetValue(targetEl, v);
    }
    if (type === 'submit') {
      const v = strPayload !== '' ? strPayload : (targetRec.lastValue ?? '');
      targetRec.lastValue = v;
      targetRec.controlValue = v;
      if (targetEl) syncTargetValue(targetEl, v);
    }
    if (type === 'keydown' || type === 'keyup') {
      const v = typeof basePayload?.value === 'string' ? basePayload.value : (targetRec.lastValue ?? '');
      if (typeof basePayload?.value === 'string') targetRec.lastValue = v;
      if (targetEl) syncTargetValue(targetEl, v);
    }
    if (type === 'change' || (type === 'input' && toggleable)) {
      if (type === 'change') matchTypes.push('isonchange', 'valuechange', 'selectionchange');
      if (toggleable) {
        const chk = numPayload !== 0 && strPayload !== 'false';
        targetRec.lastChecked = chk;
        if (targetEl) {
          setWritableProp(targetEl, 'checked', chk);
          if (checkable) syncTargetValue(targetEl, String(targetRec.props.value ?? 'on'));
        }
        if (type === 'change' && checkable) {
          syncUncontrolledCheckableChange(
            bn,
            targetRec,
            chk,
            nodes,
            elementFn,
            isConnectedToRoot,
            setWritableProp,
            scheduleDirectCommit,
          );
        }
      } else {
        const v = strPayload !== '' ? strPayload : String(numPayload);
        targetRec.lastValue = v;
        targetRec.controlValue = v;
        if (targetEl) syncTargetValue(targetEl, v);
      }
    }
    if (type === 'scroll') {
      const sy = parsedPayload?.y !== undefined ? Number(parsedPayload.y) : numPayload;
      const sx = Number(parsedPayload?.x ?? 0);
      targetRec.scrollTop = sy;
      targetRec.scrollLeft = sx;
      if (targetEl) {
        setWritableProp(targetEl, 'scrollTop', sy);
        setWritableProp(targetEl, 'scrollLeft', sx);
      }
    }
    if (type === 'headeritem' || type === 'itempress') matchTypes.push('itempress', 'headeritem');
    if (type === 'tabselect') matchTypes.push('tabselect');
    if (type === 'dismiss') {
      if (targetRec.isSheet) {
        targetRec.attrs?.delete('open');
        bn.attr?.(targetRec.handle, 'open', null);
        matchTypes.length = 0;
        matchTypes.push('close');
        resolvedEventType = 'close';
      } else matchTypes.push('requestclose', 'close');
    }

    let stopped = false;
    let immediate = false;
    let prevented = false;
    let handled = false;

    const valStr =
      type === 'input'
        ? inputValStr
        : strPayload !== ''
          ? strPayload
          : parsedPayload?.value !== undefined
            ? String(parsedPayload.value)
            : String(numPayload);
    const isKeyEvent = type === 'keydown' || type === 'keyup';
    const isBeforeInput = type === 'beforeinput';
    const isCompositionEvent = type === 'compositionstart' || type === 'compositionupdate' || type === 'compositionend';
    const isAnimationEvent =
      type === 'animationstart' ||
      type === 'animationiteration' ||
      type === 'animationend' ||
      type === 'animationcancel';
    const isTransitionEvent =
      type === 'transitionrun' || type === 'transitionstart' || type === 'transitionend' || type === 'transitioncancel';
    const keyVal = isKeyEvent
      ? typeof basePayload.key === 'string'
        ? basePayload.key
        : !parsedPayload && strPayload !== ''
          ? strPayload
          : ''
      : basePayload.key;
    const codeVal = isKeyEvent ? (typeof basePayload.code === 'string' ? basePayload.code : keyVal) : basePayload.code;
    const keyCodeVal = isKeyEvent
      ? typeof basePayload.keyCode === 'number'
        ? basePayload.keyCode
        : numPayload ||
          (keyVal === 'Enter'
            ? 13
            : keyVal === 'Escape'
              ? 27
              : keyVal === 'Tab'
                ? 9
                : keyVal === 'Backspace'
                  ? 8
                  : keyVal.length === 1
                    ? keyVal.charCodeAt(0)
                    : 0)
      : basePayload.keyCode;
    const whichVal = isKeyEvent
      ? typeof basePayload.which === 'number'
        ? basePayload.which
        : keyCodeVal
      : basePayload.which;
    const compData = isCompositionEvent
      ? 'data' in basePayload
        ? String(basePayload.data ?? '')
        : !parsedPayload && typeof extra === 'string'
          ? extra
          : !parsedPayload && typeof payload === 'string'
            ? payload
            : ''
      : undefined;
    const eventCancelable = isKeyEvent
      ? type === 'keydown'
      : isBeforeInput
        ? basePayload.cancelable !== false
        : type === 'cancel'
          ? true
          : isCompositionEvent || type === 'input' || resolvedEventType === 'close' || resolvedEventType === 'toggle'
            ? false
            : basePayload.cancelable !== undefined
              ? Boolean(basePayload.cancelable)
              : true;
    const eventValue =
      type === 'input' || type === 'change'
        ? isNumericSlider
          ? typeof parsedPayload?.value === 'number'
            ? parsedPayload.value
            : Number.isFinite(numPayload) && strPayload === ''
              ? numPayload
              : Number(valStr)
          : type === 'input'
            ? valStr
            : (parsedPayload?.value ?? valStr)
        : type === 'submit'
          ? (targetRec.lastValue ?? '')
          : basePayload.value;

    const inputHasMeta = type === 'input' && isInputJson && 'inputType' in parsedPayload;
    const inputMetaObj = inputHasMeta
      ? {
          inputType: parsedPayload.inputType ?? '',
          data: parsedPayload.data === undefined ? null : parsedPayload.data,
          isComposing: Boolean(parsedPayload.isComposing),
        }
      : null;

    const event = {
      ...basePayload,
      // A touch host sends no `button`: a contact going down or up is the primary button, as on the web.
      ...((type === 'pointerdown' || type === 'pointerup') && basePayload.button === undefined ? { button: 0 } : null),
      type: resolvedEventType,
      target: targetEl,
      currentTarget: targetEl,
      cancelable: eventCancelable,
      eventPhase: 2,
      timeStamp: typeof basePayload.timeStamp === 'number' ? basePayload.timeStamp : Date.now(),
      value: eventValue,
      text: type === 'input' ? valStr : type === 'submit' ? (targetRec.lastValue ?? '') : basePayload.text,
      checked:
        type === 'change' || (type === 'input' && toggleable)
          ? numPayload !== 0 && strPayload !== 'false'
          : (toggleClick?.nextChecked ?? basePayload.checked),
      isOn:
        type === 'change' || (type === 'input' && toggleable)
          ? numPayload !== 0 && strPayload !== 'false'
          : (toggleClick?.nextChecked ?? basePayload.isOn),
      selection: type === 'change' ? valStr : basePayload.selection,
      id: type === 'headeritem' || type === 'itempress' || type === 'tabselect' ? valStr : basePayload.id,
      scrollTop: type === 'scroll' ? targetRec.scrollTop : undefined,
      scrollLeft: type === 'scroll' ? targetRec.scrollLeft : undefined,
      ...(isKeyEvent
        ? {
            key: keyVal,
            code: codeVal,
            keyCode: keyCodeVal,
            which: whichVal,
            isComposing: Boolean(basePayload.isComposing),
            repeat: Boolean(basePayload.repeat),
            shiftKey: Boolean(basePayload.shiftKey),
            ctrlKey: Boolean(basePayload.ctrlKey),
            altKey: Boolean(basePayload.altKey),
            metaKey: Boolean(basePayload.metaKey),
          }
        : null),
      ...(isBeforeInput
        ? {
            inputType: basePayload.inputType ?? '',
            data: basePayload.data === undefined ? null : basePayload.data,
            isComposing: Boolean(basePayload.isComposing),
          }
        : null),
      ...(inputMetaObj ? inputMetaObj : null),
      ...(isCompositionEvent ? { data: compData } : null),
      ...(isAnimationEvent
        ? {
            animationName: typeof basePayload.animationName === 'string' ? basePayload.animationName : strPayload,
            elapsedTime: typeof basePayload.elapsedTime === 'number' ? basePayload.elapsedTime : numPayload / 1000,
          }
        : null),
      ...(isTransitionEvent
        ? {
            propertyName: typeof basePayload.propertyName === 'string' ? basePayload.propertyName : strPayload,
            elapsedTime: typeof basePayload.elapsedTime === 'number' ? basePayload.elapsedTime : numPayload / 1000,
          }
        : null),
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        if (event.cancelable !== false) prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
        immediate = true;
        event.__immediate = true;
      },
      persist() {},
      nativeEvent: null,
    };
    if (type === 'scroll') {
      const ch = parsedPayload?.contentHeight;
      const vh = parsedPayload?.viewportHeight;
      event.nativeEvent = {
        contentOffset: { x: event.scrollLeft || 0, y: event.scrollTop || 0 },
        ...(ch !== undefined
          ? { contentSize: { width: Number(parsedPayload?.contentWidth ?? 0), height: Number(ch) } }
          : {}),
        ...(vh !== undefined
          ? { layoutMeasurement: { width: Number(parsedPayload?.viewportWidth ?? 0), height: Number(vh) } }
          : {}),
        ...(parsedPayload?.isAtEnd !== undefined ? { isAtEnd: Boolean(parsedPayload.isAtEnd) } : {}),
      };
    } else if (type === 'layout') {
      const box = {
        x: Number(parsedPayload?.x ?? 0),
        y: Number(parsedPayload?.y ?? 0),
        width: Number(parsedPayload?.width ?? 0),
        height: Number(parsedPayload?.height ?? 0),
      };
      event.x = box.x;
      event.y = box.y;
      event.width = box.width;
      event.height = box.height;
      event.nativeEvent = { layout: box };
    } else if (type === 'input') {
      event.nativeEvent = inputMetaObj ? { text: valStr, ...inputMetaObj } : { text: valStr };
    } else if (targetRec.customTypeId >= 100) {
      event.detail = parsedPayload ?? (strPayload !== '' ? strPayload : null);
      event.nativeEvent = parsedPayload ?? { payload: strPayload !== '' ? strPayload : numPayload };
    } else {
      event.nativeEvent = event;
    }

    // Build ancestor path for bubbling events
    const path = [targetRec];
    if (BUBBLING_EVENTS.has(type)) {
      let cur = targetRec.parent;
      while (cur) {
        path.push(cur);
        cur = cur.parent;
      }
    }

    const invokeListenersPhase = (rec, phaseSuffix, fired) => {
      if (!rec.listeners) return;
      for (let t = 0; t < matchTypes.length; t++) {
        if (immediate) break;
        const set = rec.listeners.get(matchTypes[t] + phaseSuffix);
        if (!set) continue;
        for (const lid of [...set]) {
          if (immediate) break;
          if (fired.has(lid)) continue;
          fired.add(lid);
          handled = true;
          root.dispatchEvent(lid, event);
        }
      }
    };

    const invokeRefPhase = (rec, phaseSuffix) => {
      const invokedKeys = new Set();
      for (let t = 0; t < matchTypes.length; t++) {
        if (immediate) break;
        const keyName = matchTypes[t] + phaseSuffix;
        if (invokedKeys.has(keyName)) continue;
        invokedKeys.add(keyName);
        if (rec.refListeners) {
          const set = rec.refListeners.get(keyName);
          if (set) {
            for (const fn of [...set]) {
              if (immediate) break;
              handled = true;
              if (typeof fn === 'function') fn.call(event.currentTarget, event);
              else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(event);
            }
          }
        }
        if (externalRefListenerRunner && !immediate) {
          if (rec.refListenerKeys?.has(keyName)) handled = true;
          externalRefListenerRunner(rec.id, keyName, event);
        }
      }
    };

    // A pointerdown in the page reaches the document above the root (document-pointer.js).
    const toDocument = type === 'pointerdown' && path[path.length - 1] === rootRec && hasDocumentPointerDown();
    const runDispatch = () => {
      if (toDocument && dispatchDocumentPointerDown(event, true)) handled = true;
      // 1. Capture phase (ancestors top-down: JSX *Capture listeners + refListeners capture)
      for (let p = path.length - 1; p >= 1; p--) {
        if (stopped || immediate) break;
        const rec = path[p];
        event.currentTarget = elementFn(rec.id);
        event.eventPhase = 1;
        const fired = new Set();
        invokeListenersPhase(rec, 'capture', fired);
        if (!immediate) invokeRefPhase(rec, 'capture');
      }
      // 2. Target & Bubble phases (bottom-up)
      for (let p = 0; p < path.length; p++) {
        if (stopped || immediate) break;
        const rec = path[p];
        event.currentTarget = elementFn(rec.id);
        event.eventPhase = p === 0 ? 2 : 3;
        const fired = new Set();
        if (p === 0) {
          invokeListenersPhase(rec, 'capture', fired);
          if (!immediate) invokeRefPhase(rec, 'capture');
        }
        if (!immediate) invokeListenersPhase(rec, '', fired);
        if (!immediate) invokeRefPhase(rec, '');
      }
      if (toDocument && !stopped && !immediate && dispatchDocumentPointerDown(event, false)) handled = true;
    };

    try {
      runInEventScope(root, runDispatch);
    } finally {
      event.currentTarget = null;
      event.eventPhase = 0;
    }
    if (toggleClick && event.defaultPrevented) {
      revertCheckableClick(targetRec, targetEl, toggleClick, setWritableProp);
    }
    if (resolvedEventType === 'click' && !event.defaultPrevented) {
      const control = labelControl(path);
      if (control) {
        if (isTextFieldRec(control)) focusNode(control.id);
        const plan = planLabelCheckableActivation(control);
        const send = (name, value, extraArg = '') =>
          dispatchFromNative(root, elementFn, closeRequestFn, control.key, name, value, extraArg, mediaApiArg);
        const result = send('click', plan.next, plan.isCheckable ? { checked: Boolean(plan.next) } : '');
        if (plan.willToggle && !(result & 2) && isConnectedToRoot(control)) {
          if (control.props.checked == null) {
            bn.attr?.(control.handle, 'checked', plan.next ? 'true' : null);
            scheduleDirectCommit();
          }
          send('input', plan.next);
          send('change', plan.next);
        }
        handled = true;
      }
    }
    restoreControlledTextInput(bn, targetRec, targetEl, type, inputMetaObj, syncTargetValue, scheduleDirectCommit);
    restoreControlledCheckable(bn, targetRec, targetEl, type, setWritableProp, scheduleDirectCommit);
    if (type === 'dismiss' || type === 'toggle') {
      schedulePostBatchFlush();
    }
    if (liftedPointer) liftPointerBoundary(root, elementFn, liftedPointer);
    return (handled ? 1 : 0) | (event.defaultPrevented ? 2 : 0);
  }

  return {
    dispose() {
      disposed = true;
      closeStack.length = 0;
      syncCloseTargets();
      unwatchViewport();
    },
    layoutListeners,
    ariaModalNodes,
    pendingAutoFocus,
    removeCloseForNode,
    syncCloseTargets,
    schedulePostBatchFlush,
    get activeElementId() {
      return activeElementId;
    },
    set activeElementId(v) {
      activeElementId = v;
    },
    api: {
      capturedPointers,
      closeStack,
      removeCloseEntry,
      dispatchFromNative,
      flushLayoutListeners,
      setFocusChangeListener(fn) {
        focusChangeListener = typeof fn === 'function' ? fn : null;
      },
      setRefListenerRunner(fn) {
        externalRefListenerRunner = typeof fn === 'function' ? fn : null;
      },
      setMediaApi(api) {
        boundMediaApi = api || null;
      },
      setHostContext(root, elementFn) {
        if (root) boundRoot = root;
        if (typeof elementFn === 'function') boundElementFn = elementFn;
      },
      focus(id) {
        focusNode(id);
        // Mobile hosts (UIKit / Android Views) only echo focus/blur for native text inputs.
        // Dispatch synthetic blur/focus for non-text elements so programmatic focus() behaves
        // consistently with web and desktop GPUI without double-firing on text fields.
        if (!isMobileHost() || !boundRoot || !boundElementFn) return;
        if (eventScopeDepth > 0) scheduleAfterCommit(() => emitMobileFocus(id));
        else emitMobileFocus(id);
      },
      isTextField(id) {
        const rec = nodes.get(id);
        return !!rec && !rec.destroyed && isTextFieldRec(rec);
      },
      /** The enabled, shown text fields under the root in tree order (next / previous field). */
      textFieldIds() {
        const out = [];
        const visit = (rec) => {
          for (const child of rec.children) {
            if (child.destroyed || child.hiddenState) continue;
            if (isTextFieldRec(child)) {
              const p = child.props || {};
              if (p.disabled !== true && p.disabled !== 'true' && p.readOnly !== true && p.editable !== false)
                out.push(child.id);
            }
            visit(child);
          }
        };
        visit(rootRec);
        return out;
      },
      blur(id) {
        const rec = nodes.get(id);
        if (activeElementId === id) activeElementId = null;
        if (rec?.handle && typeof bn.blur === 'function') bn.blur(rec.handle);
        if (!isMobileHost() || !boundRoot || !boundElementFn) return;
        if (eventScopeDepth > 0) scheduleAfterCommit(() => emitMobileBlur(id));
        else emitMobileBlur(id);
      },
    },
  };
}
