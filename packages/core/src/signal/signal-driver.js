// Unified Signal Engine JS host driver for BakeNative.
// Connects both @bake-native/react and @bake-native/octane commits directly to `globalThis.__bn.*`
// JSI NativeState handles (zero BakeBuffer, zero JSON op streams) and dispatches platform events
// from `globalThis.__bnDispatch(key, type, payload, extra)` with full DOM capture/target/bubble.

import {
  HANDLER_BLUR,
  HANDLER_CHANGE,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_LAYOUT,
  HANDLER_LIST_BIND_ONLY,
  HANDLER_POINTER,
  STYLE_KEY,
  TAG_ID,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_UNSET,
  parseColor,
  parseDim,
} from './style-keys.js';
import {
  createPropertyWriter,
  collectText,
  resetHandleProps,
  resolveImageUrl,
  SIMPLE_STYLE_TAGS,
} from './properties.js';
import { createNodeStore } from './node-store.js';
import { createHydrationAdoptionSession } from './hydration-diagnostics.js';
import { createCommitScheduler } from './commit-scheduler.js';
import { NO_DIRECT } from '../direct-style.js';
import { createEventDispatcher, EVENT_TO_MASK, MEDIA_EVENTS } from './events.js';
import { isCheckableRec, isTextFieldRec } from './input-props.js';
import { isPopoverInvoker } from './popover-target.js';
import { composeBakeTransformMatrix, parseCssInlineString } from './style-values.js';
import { createSubtrees } from './subtrees.js';
import { swiftUiTag } from './swift-ui.js';
import { hasDocumentPointerDown, watchDocumentPointerDown } from '../document-pointer.js';

const VALUE_CONTROL_TAGS = new Set([
  'input',
  'textarea',
  'select',
  'option',
  'button',
  'progress',
  'meter',
  'output',
  'data',
  'TextInput',
  'bake-textinput',
  'swiftui-textfield',
  'swiftui-securefield',
  'swiftui-slider',
  'swiftui-picker',
  'Picker',
  'Slider',
]);

export { composeBakeTransformMatrix };

const LEAF_TEXT_TAGS = new Set([
  'Text',
  'bake-text',
  'span',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'label',
  'a',
  'strong',
  'b',
  'em',
  'code',
  'pre',
  'small',
  'option',
]);

// A text field always reports focus and blur, as a DOM text field does whatever listens: an
// ancestor's focus listener (React's bubbling onFocus, focusin) and document.activeElement
// follow it even when the field has no handler of its own.
const TEXT_FIELD_MASK = HANDLER_FOCUS | HANDLER_BLUR;

function defaultHandlers(rec) {
  if (rec.type === 'label' || isPopoverInvoker(rec) || isCheckableRec(rec)) return EVENT_TO_MASK.click;
  return isTextFieldRec(rec) ? TEXT_FIELD_MASK : 0;
}

function diffChartOnlyProps(a, b) {
  let n = 0;
  for (const key in b) {
    if (key === 'children') continue;
    n++;
    if (a[key] === b[key]) continue;
    if (key !== 'points' && key !== 'lineColor') return false;
  }
  for (const key in a) if (key !== 'children') n--;
  return n === 0;
}

function extractCustomTypeId(props) {
  if (!props) return 0;
  const raw = props.customTypeId ?? props['data-bake-custom-type'];
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 100 ? Math.trunc(n) : 0;
}

function resolveTagIdForSignal(type, props, useNativeSwiftUi = false) {
  if (type === '#text') return TAG_ID.Text;
  if (type in TAG_ID) return TAG_ID[type];
  if (type.startsWith('swiftui-')) return swiftUiTag(type, props, useNativeSwiftUi);
  if (type === 'bake-view-video') return TAG_ID.video;
  return TAG_ID.View;
}

export function createSignalSession(bn, opts = {}) {
  const rootHandle = bn.root();
  const store = createNodeStore(bn, rootHandle, updateHandlerMask);
  const { nodes, byKey, rootRec, failClosed } = store;
  const subtrees = createSubtrees(bn, store.clearHandle, handlePortalAttach, handlePortalDetach);

  function applyPortalContainerStyles(rec) {
    const handle = rec.handle;
    if (!handle) return;
    const sm = rec.styleMap;
    bn.style(handle, STYLE_KEY.position, 1, UNIT_POINT); // absolute: isolated from host box flow
    bn.style(handle, STYLE_KEY.top, 0, UNIT_POINT);
    bn.style(handle, STYLE_KEY.left, 0, UNIT_POINT);
    if (!sm?.has(STYLE_KEY.width)) bn.style(handle, STYLE_KEY.width, 100, UNIT_PERCENT);
    if (!sm?.has(STYLE_KEY.display)) bn.style(handle, STYLE_KEY.display, 0, UNIT_POINT); // flex
    if (!sm?.has(STYLE_KEY.flexDirection)) bn.style(handle, STYLE_KEY.flexDirection, 1, UNIT_POINT); // column
    if (!sm?.has(STYLE_KEY.alignItems)) bn.style(handle, STYLE_KEY.alignItems, 0, UNIT_POINT); // stretch
  }

  // Off-flow 0x0 hidden portal container on rootRec so `<BakeView>` portals never become Taffy
  // children of `<Host>` (keeping every `<Host>` a pure leaf node so Taffy applies intrinsic_size
  // natively alongside any CSS padding, border, min-height, height, width, or flex rules) and
  // `overflow: hidden` guarantees tall portals never inflate the page's scroll height.
  let portalRootRec = null;

  function ensurePortalRoot() {
    if (portalRootRec) return portalRootRec;
    const claimed = adoption?.tryClaim(rootRec.handle, TAG_ID.View);
    const h = claimed || bn.create(TAG_ID.View);
    bn.style(h, STYLE_KEY.position, 1, UNIT_POINT); // absolute
    bn.style(h, STYLE_KEY.top, 0, UNIT_POINT);
    bn.style(h, STYLE_KEY.left, 0, UNIT_POINT);
    bn.style(h, STYLE_KEY.width, 100, UNIT_PERCENT);
    bn.style(h, STYLE_KEY.height, 0, UNIT_POINT);
    bn.style(h, STYLE_KEY.overflow, 1, UNIT_POINT); // hidden
    if (typeof bn.customPayload === 'function') bn.customPayload(h, 'bake-portal-root');
    if (!claimed) bn.insert(rootRec.handle, h, adoption?.nextUnclaimedHandle(rootRec.handle));
    return (portalRootRec = { handle: h, children: [] });
  }

  function clearSubtreeHandles(rec) {
    if (rec.handle) {
      store.clearHandle(rec);
      resetHandleProps(rec);
    }
    rec.portalMounted = false;
    rec.renderedText = undefined;
    rec.wasCollapsedText = false;
    for (let i = 0; i < rec.children.length; i++) {
      clearSubtreeHandles(rec.children[i]);
    }
  }

  function materializePortal(hostRec, portalRec) {
    if (!hostRec.handle || portalRec.destroyed || portalRec.portalMounted) return;
    portalRec.portalMounted = true;
    materializeSubtree(portalRec, ensurePortalRoot(), null);
    if (portalRec.handle) {
      applyPortalContainerStyles(portalRec);
      if (typeof bn.customPayload === 'function') {
        bn.customPayload(portalRec.handle, `bake-portal:${hostRec.id}:${portalRec.id}`);
      }
    }
  }

  function handlePortalAttach(hostRec, portalRec) {
    materializePortal(hostRec, portalRec);
  }

  function handlePortalDetach(hostRec, portalRec) {
    unmountPortalsInSubtree(portalRec);
    if (portalRec.portalMounted && portalRootRec?.handle && portalRec.handle) {
      bn.remove(portalRootRec.handle, portalRec.handle);
    }
    portalRec.portalMounted = false;
    // Rust `remove_node` permanently marks detached subtrees `removed = true`; clear handles so a
    // subsequent re-attach or move to another host materializes fresh native views cleanly.
    if (!portalRec.destroyed) {
      clearSubtreeHandles(portalRec);
    }
  }

  function unmountPortalsInSubtree(rec) {
    if (!portalRootRec || !rec) return;
    // Walk bottom-up so nested `<Host>` portals inside an outer `<BakeView>` are removed from
    // `portalRootRec` before the outer portal's `clearSubtreeHandles` clears their handles.
    for (let i = 0; i < rec.children.length; i++) {
      unmountPortalsInSubtree(rec.children[i]);
    }
    if (rec.portals?.length) {
      for (let i = 0; i < rec.portals.length; i++) {
        const p = rec.portals[i];
        if (p.portalMounted && p.handle) {
          bn.remove(portalRootRec.handle, p.handle);
        }
        p.portalMounted = false;
        if (!p.destroyed) clearSubtreeHandles(p);
      }
    }
  }
  const translations = new WeakMap(); // accepted update props -> previously committed props
  const {
    dirtySelects,
    flushDirtySelects,
    applyMixedLabelDefaults,
    syncMixedLabelAttr,
    applyProps,
    applySimpleStyleDirect,
  } = createPropertyWriter(bn, store.bindToggle, subtrees, (rec, open) => {
    // An open <bake-modal> takes Android's back and Escape (events.js, `overlay` close entries).
    if (open) events.api.pushCloseEntry({ kind: 'overlay', id: rec.id });
    else events.api.removeCloseEntry({ kind: 'overlay', id: rec.id });
  });
  // Fail closed on what the core cannot lay out or the hosts cannot draw as Chromium does
  // (`Doc::unsupported_reason` in bake-core: a <fieldset>'s groove border or a box painted under
  // its rendered <legend>; a <table>'s separate borders, baseline cells, rowspan, ...). Only the
  // core knows the cascade, so it is asked after each commit, for those elements in the tree.
  function checkCommittedStyles() {
    if (failClosed.size === 0 || typeof bn.computedStyle !== 'function') return;
    for (const rec of failClosed) {
      let top = rec;
      while (top.parent) top = top.parent;
      if (top !== rootRec || !rec.handle) continue;
      const why = bn.computedStyle(rec.handle, '-bake-unsupported');
      if (why) throw new Error(`BakeNative fail-closed: <${rec.type}> ${why}`);
    }
  }

  const scheduler = createCommitScheduler(bn, checkCommittedStyles, () => events.schedulePostBatchFlush());
  const { scheduleDirectCommit, markDirty, hasPendingChanges } = scheduler;

  const events = createEventDispatcher(bn, nodes, byKey, rootRec, scheduleDirectCommit, scheduleAfterCommit);
  const { layoutListeners, ariaModalNodes, removeCloseForNode, syncCloseTargets } = events;
  const unwatchPointerDown = watchDocumentPointerDown(() => updateHandlerMask(rootRec));
  if (hasDocumentPointerDown()) updateHandlerMask(rootRec);

  const tree = bn.takeHydrationTree?.();
  let adoption = tree && createHydrationAdoptionSession(bn, rootHandle, tree.children);
  const setText = (h, s) => (adoption?.recordText(h, s), bn.text(h, s));
  let adoptedCount = 0;
  globalThis.__bakeAdopting = Boolean(adoption);
  const keyedSheets = new Set();
  // Keep both behind the same frame boundary while the first commit adopts the screen.
  function scheduleAfterCommit(callback) {
    if (adoptedCount && globalThis.__bakeAdopting) requestAnimationFrame(() => callback());
    else queueMicrotask(callback);
  }

  function isLeafTextContainer(rec) {
    return LEAF_TEXT_TAGS.has(rec.type) || rec.type === 'swiftui-text';
  }

  function findNextHandleAfter(parentRec, idx) {
    for (let i = idx + 1; i < parentRec.children.length; i++) {
      if (parentRec.children[i].handle) return parentRec.children[i].handle;
    }
    return null;
  }

  function syncTextRuns(parentRec) {
    if (!parentRec || !parentRec.handle) return;
    if (
      subtrees.isRoot(parentRec) ||
      parentRec.type === 'select' ||
      parentRec.type === 'swiftui-picker' ||
      parentRec.type === 'option' ||
      parentRec.type === 'swiftui-toggle' ||
      (parentRec.type === 'swiftui-button' && parentRec.buttonLabelHandle)
    )
      return;
    const children = parentRec.children;
    if (parentRec.wasCollapsedText) {
      setText(parentRec.handle, '');
      parentRec.wasCollapsedText = false;
    }
    if (parentRec.type === 'label' && children.some((c) => c.type !== '#text')) {
      applyMixedLabelDefaults(parentRec);
    }
    let i = 0;
    while (i < children.length) {
      if (children[i].type !== '#text') {
        i++;
        continue;
      }
      const start = i;
      let text = '';
      while (i < children.length && children[i].type === '#text') {
        text += children[i].textValue || '';
        i++;
      }
      const end = i - 1;
      const leader = children[start];
      // Remove any stray handles from follower #text nodes in the coalesced run
      for (let k = start + 1; k <= end; k++) {
        const follower = children[k];
        if (follower.handle) {
          bn.remove(parentRec.handle, follower.handle);
          store.clearHandle(follower);
          follower.renderedText = undefined;
        }
      }
      if (!leader.handle) {
        const before = findNextHandleAfter(parentRec, end);
        let claimed = adoption?.tryClaim(parentRec.handle, TAG_ID.Text, 0, before);
        let isNew = false;
        if (!claimed) {
          claimed = bn.create(TAG_ID.Text);
          isNew = true;
        }
        store.bindHandle(leader, claimed);
        bn.attr(claimed, 'data-bake-text', '1');
        setText(claimed, text);
        leader.renderedText = text;
        if (isNew) {
          bn.insert(parentRec.handle, claimed, before ?? adoption?.nextUnclaimedHandle(parentRec.handle));
        }
      } else if (leader.renderedText !== text) {
        setText(leader.handle, text);
        leader.renderedText = text;
      }
    }
  }

  function syncParentLeafText(parentRec) {
    if (!parentRec) return;
    if (subtrees.invalidate(parentRec) || !parentRec.handle) return;
    if (parentRec.type === 'option' || parentRec.parent?.type === 'swiftui-picker') {
      if (parentRec.parent?.type === 'select' || parentRec.parent?.type === 'swiftui-picker') {
        dirtySelects.add(parentRec.parent);
      }
      return;
    }
    if (isLeafTextContainer(parentRec)) {
      const onlyText = parentRec.children.every((c) => c.type === '#text');
      if (onlyText) {
        for (let i = 0; i < parentRec.children.length; i++) {
          const c = parentRec.children[i];
          if (c.handle) {
            bn.remove(parentRec.handle, c.handle);
            store.clearHandle(c);
            c.renderedText = undefined;
          }
        }
        setText(parentRec.handle, collectText(parentRec));
        parentRec.wasCollapsedText = true;
        return;
      }
    }
    // Removing a view cannot join text runs in an element-only container.
    if (parentRec.hadTextChild || parentRec.type === 'label') syncTextRuns(parentRec);
  }

  function materializeSubtree(rec, parentRec, beforeRec) {
    if (subtrees.isChildType(rec.type)) return;
    if (rec.type === 'option') {
      if (parentRec?.type === 'select') dirtySelects.add(parentRec);
      return;
    }
    if (rec.type === '#text' && parentRec) {
      if (parentRec.type === 'swiftui-toggle' || (parentRec.type === 'swiftui-button' && parentRec.buttonLabelHandle)) {
        return;
      }
      if (parentRec.type === 'option' || parentRec.parent?.type === 'swiftui-picker') {
        if (parentRec.parent?.type === 'select' || parentRec.parent?.type === 'swiftui-picker') {
          dirtySelects.add(parentRec.parent);
        }
        return;
      }
      if (isLeafTextContainer(parentRec) && parentRec.children.every((c) => c.type === '#text')) {
        syncParentLeafText(parentRec);
        return;
      }
      syncTextRuns(parentRec);
      return;
    }

    // If an element child is being inserted into a leaf text container that previously collapsed
    // text directly on the parent, clear parent text and materialize text runs cleanly.
    // The text before the element becomes runs first, ahead of it: adopting a baked first screen
    // claims the baked nodes in tree order, so the element must not take a run's node.
    if (parentRec && isLeafTextContainer(parentRec) && parentRec.wasCollapsedText) {
      syncTextRuns(parentRec);
    }

    const leafText = isLeafTextContainer(rec);
    const collapseLeafText = leafText && rec.children.length > 0 && rec.children.every((c) => c.type === '#text');
    const before = beforeRec ? findNextHandleAfter(parentRec, parentRec.children.indexOf(rec)) : null;
    if (!rec.handle) {
      let claimed = adoption?.tryClaim(parentRec.handle, rec.kind, rec.customTypeId, before);
      let isNew = false;
      if (!claimed) {
        if (rec.customTypeId >= 100 && typeof bn.createCustom === 'function') {
          claimed = bn.createCustom(rec.customTypeId);
        } else {
          claimed = bn.create(rec.kind);
        }
        isNew = true;
      }
      store.bindHandle(rec, claimed);
      applyProps(rec, rec.props || {}, true, adoption);
      if (rec.handlerMask) {
        bn.handlers(claimed, rec.handlerMask);
        if (rec.toggleSwitchHandle) bn.handlers(rec.toggleSwitchHandle, rec.handlerMask);
      } else if (rec.customTypeId >= 100 && typeof bn.handlers === 'function') {
        bn.handlers(claimed, HANDLER_LAYOUT);
      }
      if (isNew) {
        bn.insert(parentRec.handle, rec.handle, before ?? adoption?.nextUnclaimedHandle(parentRec.handle));
      } else if (leafText && !collapseLeafText && rec.lastInlineText === undefined) {
        // A baked leaf stores text on the parent itself. Pruning children cannot clear it.
        setText(rec.handle, '');
      }
    } else {
      bn.insert(parentRec.handle, rec.handle, before ?? adoption?.nextUnclaimedHandle(parentRec.handle));
    }

    if (subtrees.isRoot(rec)) {
      if (rec.portals?.length) {
        for (let i = 0; i < rec.portals.length; i++) {
          materializePortal(rec, rec.portals[i]);
        }
      }
      return;
    }
    if (rec.type === 'select' || rec.type === 'swiftui-picker') {
      dirtySelects.add(rec);
      return;
    }
    if (rec.type === 'swiftui-toggle') {
      return;
    }

    // Recurse top-down to materialize/adopt all children in exact pre-order!
    if (collapseLeafText) {
      setText(rec.handle, collectText(rec));
      rec.wasCollapsedText = true;
    } else {
      if (rec.type === 'label' && rec.children.some((c) => c.type !== '#text')) {
        applyMixedLabelDefaults(rec);
      }
      let i = 0;
      while (i < rec.children.length) {
        const child = rec.children[i];
        if (child.type === '#text') {
          if (rec.type === 'swiftui-button' && rec.buttonLabelHandle) {
            i++;
            continue;
          }
          const start = i;
          let text = '';
          while (i < rec.children.length && rec.children[i].type === '#text') {
            text += rec.children[i].textValue || '';
            i++;
          }
          const leader = rec.children[start];
          if (!leader.handle) {
            let claimed = adoption?.tryClaim(rec.handle, TAG_ID.Text);
            let isNew = false;
            if (!claimed) {
              claimed = bn.create(TAG_ID.Text);
              isNew = true;
            }
            store.bindHandle(leader, claimed);
            bn.attr(claimed, 'data-bake-text', '1');
            setText(claimed, text);
            leader.renderedText = text;
            if (isNew) bn.insert(rec.handle, claimed, adoption?.nextUnclaimedHandle(rec.handle));
          } else if (leader.renderedText !== text) {
            setText(leader.handle, text);
            leader.renderedText = text;
          }
        } else {
          materializeSubtree(child, rec, null);
          i++;
        }
      }
    }
  }

  function attachSubtree(parentRec, childRec, beforeRec) {
    // Reparent if already attached
    const oldParent = childRec.parent;
    if (oldParent) {
      const oldIdx = oldParent.children.indexOf(childRec);
      if (oldIdx >= 0) oldParent.children.splice(oldIdx, 1);
      if (childRec.handle && oldParent.handle && !childRec.portalHost) {
        bn.remove(oldParent.handle, childRec.handle);
      }
      if (oldParent !== parentRec) {
        syncParentLeafText(oldParent);
      }
    }
    childRec.parent = parentRec;
    // Avoid scanning every sibling on every insert into an element-only container.
    if (childRec.type === '#text') parentRec.hadTextChild = true;
    if (beforeRec) {
      const idx = parentRec.children.indexOf(beforeRec);
      if (idx >= 0) parentRec.children.splice(idx, 0, childRec);
      else parentRec.children.push(childRec);
    } else {
      parentRec.children.push(childRec);
    }

    if (subtrees.attach(parentRec, childRec)) return;
    if (parentRec.type === 'select' || parentRec.type === 'swiftui-picker') {
      dirtySelects.add(parentRec);
      return;
    }

    // Defer native handle creation/adoption until parent is connected to the live root!
    // This guarantees top-down pre-order adoption with viewsCreatedOnAdopt === 0.
    if (!parentRec.handle) {
      if (oldParent?.handle && childRec.handle && !childRec.portalHost) {
        unmountPortalsInSubtree(childRec);
      }
      return;
    }

    materializeSubtree(childRec, parentRec, beforeRec);
    // Only a live insertion can split existing runs. During the initial tree walk,
    // syncing later runs here would insert them ahead of still-unmounted siblings.
    if (childRec.type !== '#text' && parentRec.hadTextChild) syncTextRuns(parentRec);
  }

  function updateHandlerMask(rec) {
    let mask = defaultHandlers(rec);
    if (rec.listeners) {
      for (const evType of rec.listeners.keys()) {
        const base = evType.endsWith('capture') ? evType.slice(0, -7) : evType;
        mask |= EVENT_TO_MASK[evType] || EVENT_TO_MASK[base] || 0;
        if (rec.type === 'swiftui-slider' && evType === 'valuechange') {
          mask |= HANDLER_INPUT | HANDLER_CHANGE;
        }
      }
    }
    if (rec.refListeners) {
      for (const key of rec.refListeners.keys()) {
        const base = key.endsWith('capture') ? key.slice(0, -7) : key;
        mask |= EVENT_TO_MASK[base] || 0;
      }
    }
    if (rec.refListenerKeys) {
      for (const key of rec.refListenerKeys) {
        const base = key.endsWith('capture') ? key.slice(0, -7) : key;
        mask |= EVENT_TO_MASK[base] || 0;
      }
    }
    // The document's pointerdown listeners hear a press anywhere in the page (document-pointer.js).
    if (rec === rootRec && hasDocumentPointerDown()) mask |= HANDLER_POINTER;
    if (
      rec.customTypeId >= 100 &&
      mask === 0 &&
      (rec.listeners?.size > 0 || rec.refListeners?.size > 0 || rec.refListenerKeys?.size > 0)
    ) {
      mask |= HANDLER_LAYOUT;
    }
    // Keep the scroll bit for legacy hosts. Opt out of native unbind only for a
    // plain onBind list, and restore both callbacks as soon as listeners change.
    if (
      rec.kind === TAG_ID.List &&
      rec.listeners?.size === 1 &&
      rec.listeners.has('bind') &&
      !rec.refListeners?.size &&
      !rec.refListenerKeys?.size
    ) {
      mask |= HANDLER_LIST_BIND_ONLY;
    }
    if (mask !== rec.handlerMask) {
      rec.handlerMask = mask;
      if (rec.handle) {
        bn.handlers(rec.handle, mask);
        if (rec.toggleSwitchHandle) bn.handlers(rec.toggleSwitchHandle, mask);
        scheduleDirectCommit();
      }
    }
  }

  function retireNode(rec) {
    subtrees.forget(rec);
    store.destroy(rec);
    layoutListeners.delete(rec);
    ariaModalNodes.delete(rec);
    removeCloseForNode(rec.id);
  }

  function applyCommand(c) {
    switch (c.op) {
      case 'create':
      case 'recreate': {
        const prev = c.op === 'recreate' ? nodes.get(c.id) : null;
        const parent = prev?.parent;
        let nextSibling = null;
        if (prev) {
          const prevWasPortal = Boolean(prev.portalHost);
          if (parent) {
            const idx = parent.children.indexOf(prev);
            if (idx >= 0) {
              nextSibling = parent.children[idx + 1] || null;
              parent.children.splice(idx, 1);
            }
            if (!prevWasPortal && prev.handle && parent.handle) {
              bn.remove(parent.handle, prev.handle);
              unmountPortalsInSubtree(prev);
            }
          }
          retireNode(prev);
        }
        const type = c.type || 'div';
        const props = c.props || {};
        const customTypeId = extractCustomTypeId(props);
        const kind = customTypeId ? TAG_ID.Custom : resolveTagIdForSignal(type, props, subtrees.useNativeSwiftUi);
        const rec = store.create(c.id, type, props, kind, customTypeId, prev);
        rec.handlerMask |= defaultHandlers(rec);
        if (rec.listeners?.has('layout') || rec.listeners?.has('parentlayout')) layoutListeners.add(rec);
        if (props['aria-modal'] === 'true' || props['aria-modal'] === true) ariaModalNodes.add(rec);
        if (parent) attachSubtree(parent, rec, nextSibling);
        break;
      }
      case 'insert':
      case 'move': {
        const parent = c.parent == null ? rootRec : nodes.get(c.parent) || rootRec;
        const child = nodes.get(c.id);
        const before = c.before != null ? nodes.get(c.before) : null;
        if (!child) break;
        attachSubtree(parent, child, before);
        if (child.modalOpen) syncCloseTargets();
        break;
      }
      case 'remove': {
        const parent = c.parent == null ? rootRec : nodes.get(c.parent) || rootRec;
        const child = nodes.get(c.id ?? c.child);
        if (!child) break;
        const siblings = parent.children;
        if (siblings[0] === child) siblings.shift();
        else if (siblings[siblings.length - 1] === child) siblings.pop();
        else {
          const idx = siblings.indexOf(child);
          if (idx >= 0) siblings.splice(idx, 1);
        }
        child.parent = null;
        if (child.modalOpen) syncCloseTargets();
        if (child.handle && parent.handle && !child.portalHost) {
          bn.remove(parent.handle, child.handle);
          unmountPortalsInSubtree(child);
        }
        if (subtrees.detach(parent, child)) break;
        if (parent.type === 'select' || parent.type === 'swiftui-picker') {
          dirtySelects.add(parent);
        } else {
          syncParentLeafText(parent);
        }
        break;
      }
      case 'destroy': {
        const rec = nodes.get(c.id);
        if (!rec) break;
        const wasPortal = Boolean(rec.portalHost);
        retireNode(rec);
        if (events.activeElementId === c.id) events.activeElementId = null;
        if (rec.parent) {
          const idx = rec.parent.children.indexOf(rec);
          if (idx >= 0) rec.parent.children.splice(idx, 1);
          if (!wasPortal && rec.handle && rec.parent.handle) {
            bn.remove(rec.parent.handle, rec.handle);
            unmountPortalsInSubtree(rec);
          }
          syncParentLeafText(rec.parent);
          rec.parent = null;
        }
        break;
      }
      case 'update': {
        const rec = nodes.get(c.id);
        if (!rec) break;
        if (rec.type === '#text') {
          const nextText = String(c.props?.value ?? '');
          if (rec.textValue !== nextText) {
            rec.textValue = nextText;
            const p = rec.parent;
            if (p) {
              if (p.wasCollapsedText && p.children.length === 1 && p.handle) {
                setText(p.handle, nextText);
              } else {
                syncParentLeafText(p);
              }
            } else if (rec.handle) {
              setText(rec.handle, nextText);
            }
          }
        } else {
          const nextProps = c.props || {};
          if (nextProps['aria-modal'] === 'true' || nextProps['aria-modal'] === true) ariaModalNodes.add(rec);
          else ariaModalNodes.delete(rec);
          applyProps(rec, nextProps, false, adoption);
          // A button that starts or stops naming a popover starts or stops hearing presses.
          if (rec.type === 'button' || rec.type === 'input') updateHandlerMask(rec);
          if (rec.portalHost) {
            applyPortalContainerStyles(rec);
            subtrees.invalidate(rec.portalHost);
          } else if (rec.parent?.portalHost) {
            subtrees.invalidate(rec.parent.portalHost);
          }
        }
        break;
      }
      case 'visibility': {
        const rec = nodes.get(c.id);
        if (!rec) break;
        const hidden = c.state === 'hidden';
        rec.hiddenState = hidden;
        if (rec.subtreeRoot) subtrees.invalidate(rec);
        else if (rec.portalHost) subtrees.invalidate(rec.portalHost);
        if (rec.handle) {
          if (hidden) {
            bn.style(rec.handle, STYLE_KEY.display, 3, UNIT_POINT); // Display::None
          } else {
            const orig = rec.styleMap?.get(STYLE_KEY.display);
            if (orig) bn.style(rec.handle, STYLE_KEY.display, orig.value, orig.unit);
            else bn.style(rec.handle, STYLE_KEY.display, 0, UNIT_UNSET);
            if (rec.portalHost) applyPortalContainerStyles(rec);
          }
        }
        break;
      }
      case 'set-transform': {
        const rec = nodes.get(c.id);
        if (!rec || !rec.handle) break;
        const f = c.transform && typeof c.transform === 'object' ? c.transform.$$bakeTransform : null;
        if (Array.isArray(f) && f.length === 3 && f[0] === 1) {
          if (typeof bn.translate === 'function') {
            bn.translate(rec.handle, f[1], f[2]);
            break;
          }
          if (typeof bn.transform === 'function') {
            bn.transform(rec.handle, 1, 0, 0, 1, f[1], f[2]);
            break;
          }
        }
        const mat = composeBakeTransformMatrix(c.transform);
        if (mat && mat[0] === 1 && mat[1] === 0 && mat[2] === 0 && mat[3] === 1 && typeof bn.translate === 'function') {
          bn.translate(rec.handle, mat[4], mat[5]);
        } else if (mat && typeof bn.transform === 'function') {
          bn.transform(rec.handle, mat[0], mat[1], mat[2], mat[3], mat[4], mat[5]);
        } else {
          const nextProps = { ...rec.props, style: { ...(rec.props?.style || {}), transform: c.transform } };
          applyProps(rec, nextProps, false, adoption);
        }
        break;
      }
      case 'event': {
        const rec = nodes.get(c.id);
        if (!rec) break;
        const evType = String(c.type || '').toLowerCase();
        // Remove previous listener for this (id, evType)
        const prevSet = rec.listeners?.get(evType);
        if (prevSet) {
          rec.listeners.delete(evType);
          if (
            (evType === 'layout' || evType === 'parentlayout') &&
            !rec.listeners.has('layout') &&
            !rec.listeners.has('parentlayout')
          ) {
            layoutListeners.delete(rec);
          }
        }
        if (c.listener && c.listener.id != null) {
          const set = new Set([c.listener.id]);
          (rec.listeners ??= new Map()).set(evType, set);
          if (evType === 'layout' || evType === 'parentlayout') {
            rec.lastLayout = null;
            layoutListeners.add(rec);
          }
        }
        updateHandlerMask(rec);
        break;
      }
      default:
        break;
    }
  }

  function tryTranslate(command) {
    const previous = translations.get(command.props);
    const rec = nodes.get(command.id);
    const style = command.props.style;
    if (!rec?.handle || rec.props !== previous || rec.translationBinding?.last !== style) return false;
    rec.translationBinding = null;
    const f = style.transform?.$$bakeTransform;
    if (f?.length !== 3 || f[0] !== 1 || !Number.isFinite(f[1]) || !Number.isFinite(f[2])) return false;
    if (!bn.tryStyleTranslate(rec.handle, f[1], f[2])) return false;
    rec.props = command.props;
    rec.lastStyleRef = style;
    rec.styleMap.get(STYLE_KEY.translateX).value = f[1];
    rec.styleMap.get(STYLE_KEY.translateY).value = f[2];
    return true;
  }

  function applyBatch(batch, root, elementFn) {
    events.api.setHostContext(root, elementFn);
    scheduler.applyBatch(batch, writeBatch);
  }

  function writeBatch(batch) {
    const cmds = batch?.commands;
    // A class or layout update in the same batch must take effect in normal commit order.
    const onlyTranslations =
      !hasPendingChanges() &&
      Array.isArray(cmds) &&
      cmds.length > 0 &&
      cmds.every((c) => c.op === 'update' && translations.has(c.props));
    let needsCommit = !onlyTranslations;
    if (Array.isArray(cmds)) {
      for (let i = 0; i < cmds.length; i++) {
        const command = cmds[i];
        if (onlyTranslations && tryTranslate(command)) continue;
        applyCommand(command);
        needsCommit = true;
      }
    }
    subtrees.flush();
    flushDirtySelects();
    if (adoption) {
      adoptedCount = adoption.finish();
      adoption = null;
      // Layout effects still run in this commit. Portals must see adoption
      // through those effects so they mount on the next frame.
      queueMicrotask(() => {
        globalThis.__bakeAdopting = false;
      });
    }
    return needsCommit;
  }

  function createHostMutations(allowImmediateStyle = true) {
    const mutations = {
      commitTextUpdate(id, text, record) {
        let rec = record.hostState;
        if (!rec || rec.destroyed || rec.id !== id) rec = record.hostState = nodes.get(id) ?? null;
        if (!rec || rec.destroyed) return 0;
        if (rec.textValue === text) return 2;
        const p = rec.parent;
        if (!p) {
          if (!rec.handle) return 0;
          rec.textValue = text;
          bn.text(rec.handle, text);
          markDirty();
          return 1;
        }
        if (rec.subtreeRoot) return 0;
        if (p.wasCollapsedText && p.children.length === 1 && p.handle) {
          rec.textValue = text;
          bn.text(p.handle, text);
          markDirty();
          return 1;
        }
        if (p.handle && isLeafTextContainer(p)) {
          rec.textValue = text;
          syncParentLeafText(p);
          markDirty();
          return 1;
        }
        return 0;
      },
      commitPropUpdate(id, type, name, value, nextProps, record) {
        let rec = record.hostState;
        if (!rec || rec.destroyed || rec.id !== id) rec = record.hostState = nodes.get(id) ?? null;
        const h = rec?.handle;
        if (!h || rec.destroyed) return 0;
        if (rec.portalHost || rec.parent?.portalHost) return 0;
        if (name === 'style') {
          const status = applySimpleStyleDirect(rec, type, value);
          if (status !== 0) rec.props = nextProps;
          if (status === 1) markDirty();
          return status;
        }
        if (name === 'class' || name === 'className') {
          if (subtrees.isRoot(rec)) return 0;
          const cls = nextProps.className ?? nextProps.class ?? '';
          const clsStr = typeof cls === 'string' ? cls : '';
          rec.props = nextProps;
          if (clsStr === rec.lastClass) return 2;
          bn.className(h, clsStr);
          rec.lastClass = clsStr;
          if (rec.mixedLabelApplied) syncMixedLabelAttr(rec);
          markDirty();
          return 1;
        }
        if (name === 'src' && (type === 'img' || type === 'Image' || type === 'bake-image')) {
          const imgSrc = resolveImageUrl(nextProps);
          if (imgSrc === null) return 0;
          rec.props = nextProps;
          if (imgSrc === rec.lastImageSrc) return 2;
          bn.image(h, imgSrc);
          rec.lastImageSrc = imgSrc;
          markDirty();
          return 1;
        }
        if (type === 'bake-chart' || type === 'Chart') {
          if (name === 'points') {
            if (typeof bn.chart !== 'function' || value == null) return 0;
            if (value === rec.lastChartPts) {
              rec.props = nextProps;
              return 2;
            }
            const pts =
              value instanceof Float32Array
                ? value
                : Array.isArray(value) || ArrayBuffer.isView(value)
                  ? new Float32Array(value)
                  : null;
            if (!pts) return 0;
            bn.chart(h, pts);
            rec.lastChartPts = value;
            rec.props = nextProps;
            markDirty();
            return 1;
          }
          if (name === 'lineColor') {
            if (value == null) return 0;
            if (value === rec.lastLineColor) {
              rec.props = nextProps;
              return 2;
            }
            rec.lastLineColor = value;
            const colorVal = parseColor(value);
            bn.style(h, STYLE_KEY.lineColor, colorVal, UNIT_POINT);
            if (rec.styleMap) {
              rec.styleMap.set(STYLE_KEY.lineColor, { value: colorVal, unit: UNIT_POINT });
            }
            rec.props = nextProps;
            markDirty();
            return 1;
          }
        }
        return 0;
      },
      resetAfterCommit: scheduler.resetAfterCommit,
    };
    if (allowImmediateStyle && typeof bn.tryStyleTranslate === 'function') {
      mutations.prepareStyleEntry = (id, source, key, value) => {
        if (hasPendingChanges() || key !== 'transform') return null;
        const f = value && typeof value === 'object' ? value.$$bakeTransform : null;
        if (f?.length !== 3 || f[0] !== 1 || !Number.isFinite(f[1]) || !Number.isFinite(f[2])) return null;
        let cache = source.hostState;
        if (cache !== undefined && cache !== null) {
          const rec = cache.rec;
          if (
            cache.nodes === nodes &&
            !rec.destroyed &&
            rec.id === id &&
            rec.handle &&
            (rec.lastStyleRef === source.last || rec.lastStyleRef === cache) &&
            rec.styleMap === cache.styleMap
          ) {
            return cache;
          }
          source.hostState = null;
        }
        const srcStyle = source.style;
        if (srcStyle[NO_DIRECT] === true || 'translateX' in srcStyle || 'translateY' in srcStyle) return null;
        const rec = nodes.get(id);
        if (!rec || rec.destroyed || !rec.handle || rec.type === 'svg' || rec.lastStyleRef !== source.last) {
          return null;
        }
        const txEntry = rec.styleMap?.get(STYLE_KEY.translateX);
        const tyEntry = rec.styleMap?.get(STYLE_KEY.translateY);
        if (!txEntry || !tyEntry) return null;
        cache = { nodes, rec, styleMap: rec.styleMap, txEntry, tyEntry };
        source.hostState = cache;
        return cache;
      };
      mutations.commitStyleEntry = (cache, _key, value) => {
        const f = value.$$bakeTransform;
        if (!bn.tryStyleTranslate(cache.rec.handle, f[1], f[2])) return false;
        cache.txEntry.value = f[1];
        cache.tyEntry.value = f[2];
        cache.rec.lastStyleRef = cache;
        return true;
      };
    }
    return mutations;
  }

  const defaultHostMutations = createHostMutations(true);

  return {
    bn,
    nodes,
    byKey,
    rootRec,
    ...events.api,
    /** Call when retiring this session and its native host. */
    dispose() {
      scheduler.dispose();
      unwatchPointerDown();
      events.dispose();
    },
    scheduleAfterCommit,
    get adoptedCount() {
      return adoptedCount;
    },
    get activeElementId() {
      return events.activeElementId;
    },
    set activeElementId(v) {
      events.activeElementId = v;
    },
    // Observe the notification, then apply only the update Octane actually commits.
    trackStyleBinding(source, id) {
      const rec = nodes.get(id);
      if (rec) {
        rec.translationBinding =
          rec.lastStyleRef === source.last &&
          !rec.subtreeRoot &&
          rec.type !== 'svg' &&
          source.style[NO_DIRECT] !== true &&
          source.keys.length === 1 &&
          source.keys[0] === 'transform' &&
          rec.styleMap?.has(STYLE_KEY.translateX) &&
          rec.styleMap.has(STYLE_KEY.translateY)
            ? source
            : null;
      }
      return false;
    },
    classifyTranslation(previous, next) {
      if (typeof bn.tryStyleTranslate !== 'function') return;
      const style = previous.style;
      const old = style?.transform?.$$bakeTransform;
      if (old?.length === 3 && old[0] === 1 && !('translateX' in style) && !('translateY' in style)) {
        translations.set(next, previous);
      }
    },
    applyBatch,
    createHostMutations,
    hostMutations: defaultHostMutations,
    tryUpdateDirect(rec, type, previous, next, onlyStyle, attrs) {
      const h = rec?.handle;
      if (!h || rec.destroyed) return false;
      if (rec.portalHost || rec.parent?.portalHost) return false;
      if (onlyStyle && SIMPLE_STYLE_TAGS.has(type)) {
        const rawStyle = next.style;
        if (attrs.style === rawStyle) return true;
        if (applySimpleStyleDirect(rec, type, rawStyle) === 0) return false;
        attrs.style = rawStyle;
        if (rec.props !== attrs) rec.props = attrs;
        return true;
      }
      if (
        (type === 'bake-chart' || type === 'Chart') &&
        typeof bn.chart === 'function' &&
        next.points != null &&
        diffChartOnlyProps(previous, next)
      ) {
        if (next.lineColor !== rec.lastLineColor) {
          if (next.lineColor == null) return false;
          rec.lastLineColor = next.lineColor;
          const colorVal = parseColor(next.lineColor);
          bn.style(h, STYLE_KEY.lineColor, colorVal, UNIT_POINT);
          if (rec.styleMap) {
            rec.styleMap.set(STYLE_KEY.lineColor, { value: colorVal, unit: UNIT_POINT });
          }
        }
        if (next.points !== rec.lastChartPts) {
          const pts =
            next.points instanceof Float32Array
              ? next.points
              : Array.isArray(next.points) || ArrayBuffer.isView(next.points)
                ? new Float32Array(next.points)
                : null;
          if (!pts) return false;
          bn.chart(h, pts);
          rec.lastChartPts = next.points;
        }
        attrs.points = next.points;
        attrs.lineColor = next.lineColor;
        if (rec.props !== attrs) rec.props = attrs;
        return true;
      }
      return false;
    },
    commitDirect: scheduler.commitDirect,
    scheduleDirectCommit,
    setRootOverflow(val) {
      if (!rootHandle || typeof bn.style !== 'function') return;
      const locked = val === 'hidden' || val === 'clip';
      bn.style(rootHandle, STYLE_KEY.overflow, locked ? 1 : 0, UNIT_POINT);
      scheduleDirectCommit();
    },
    getHandle(id) {
      return nodes.get(id)?.handle ?? null;
    },
    keyForId(id) {
      const rec = nodes.get(id);
      return rec && rec.key ? rec.key : id;
    },
    // `key` names the sheet: a host that keeps stylesheets by key replaces the one it has under
    // that key (empty CSS: drops it). A sheet with no key is only ever added.
    addStylesheet(css, key) {
      if (typeof bn.stylesheet !== 'function') return;
      if (key !== undefined) {
        if (css || keyedSheets.has(key)) bn.stylesheet(String(css ?? ''), String(key));
        if (css) keyedSheets.add(key);
        else keyedSheets.delete(key);
      } else if (css) bn.stylesheet(String(css));
    },
    setTransformDirect(id, transformVal) {
      const rec = nodes.get(id);
      const h = rec?.handle;
      if (!h) return false;
      if (transformVal && typeof transformVal === 'object' && transformVal._pure === 1) {
        if (typeof bn.translate === 'function') {
          const applied = bn.translate(h, transformVal._tx, transformVal._ty);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        if (typeof bn.transform === 'function') {
          const applied = bn.transform(h, 1, 0, 0, 1, transformVal._tx, transformVal._ty);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        return false;
      }
      const f = transformVal && typeof transformVal === 'object' ? transformVal.$$bakeTransform : null;
      if (Array.isArray(f) && f.length === 3 && f[0] === 1) {
        if (typeof bn.translate === 'function') {
          const applied = bn.translate(h, f[1], f[2]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        if (typeof bn.transform === 'function') {
          const applied = bn.transform(h, 1, 0, 0, 1, f[1], f[2]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        return false;
      }
      const mat = composeBakeTransformMatrix(transformVal);
      if (mat) {
        if (mat[0] === 1 && mat[1] === 0 && mat[2] === 0 && mat[3] === 1 && typeof bn.translate === 'function') {
          const applied = bn.translate(h, mat[4], mat[5]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        if (typeof bn.transform === 'function') {
          const applied = bn.transform(h, mat[0], mat[1], mat[2], mat[3], mat[4], mat[5]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
      }
      return false;
    },
    setOpacityDirect(id, opacity) {
      const rec = nodes.get(id);
      if (!rec?.handle || typeof bn.opacity !== 'function') return false;
      bn.opacity(rec.handle, opacity);
      scheduleDirectCommit();
      return true;
    },
    getControlValue(id) {
      const rec = nodes.get(id);
      if (!rec || !VALUE_CONTROL_TAGS.has(rec.type)) return undefined;
      if (rec.type === 'input' && (rec.props?.type === 'checkbox' || rec.props?.type === 'radio')) {
        return String(rec.props?.value ?? 'on');
      }
      if (rec.lastValue !== undefined) return rec.lastValue;
      if (rec.props?.value !== undefined) return String(rec.props.value);
      if (rec.props?.text !== undefined) return String(rec.props.text);
      if (rec.props?.defaultValue !== undefined) return String(rec.props.defaultValue);
      return '';
    },
    setControlValue(id, value) {
      const rec = nodes.get(id);
      if (!rec || rec.destroyed || !VALUE_CONTROL_TAGS.has(rec.type)) return false;
      const str = value == null ? '' : String(value);
      rec.lastValue = str;
      rec.controlValue = str;
      if (rec.handle && typeof bn.attr === 'function') {
        bn.attr(rec.handle, 'value', str);
        if (rec.attrs?.has('value')) rec.attrs.set('value', str);
      }
      scheduleDirectCommit();
      return true;
    },
    getRect(id) {
      const rec = nodes.get(id);
      if (!rec?.handle || typeof bn.rect !== 'function') return { x: 0, y: 0, width: 0, height: 0 };
      return bn.rect(rec.handle) || { x: 0, y: 0, width: 0, height: 0 };
    },
    // scrollWidth / scrollHeight from the core's layout (the box's own size where it has none).
    getScrollSize(id) {
      const rec = nodes.get(id);
      if (rec?.handle && typeof bn.scrollSize === 'function') {
        const s = bn.scrollSize(rec.handle);
        if (s) return s;
      }
      const r = this.getRect(id);
      return { width: r.width, height: r.height };
    },
    getScrollOffset(id) {
      const rec = nodes.get(id);
      return { x: rec?.scrollLeft || 0, y: rec?.scrollTop || 0 };
    },
    getComputedStyle(id, prop) {
      const rec = nodes.get(id);
      if (!rec) return '';
      const p = String(prop || '');
      if (rec.handle && typeof bn.computedStyle === 'function') {
        const nativeVal = bn.computedStyle(rec.handle, p);
        if (nativeVal !== undefined && nativeVal !== null && nativeVal !== '') return String(nativeVal);
      }
      const rawStyle = rec.props?.style;
      let styleObj = null;
      if (typeof rawStyle === 'string') styleObj = parseCssInlineString(rawStyle);
      else if (rawStyle && typeof rawStyle === 'object') {
        styleObj = Array.isArray(rawStyle)
          ? Object.assign({}, ...rawStyle.filter((x) => x && typeof x === 'object'))
          : rawStyle;
      }
      if (styleObj) {
        if (p in styleObj && styleObj[p] != null) return String(styleObj[p]);
        const kebab = p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        if (kebab in styleObj && styleObj[kebab] != null) return String(styleObj[kebab]);
        const camel = p.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (camel in styleObj && styleObj[camel] != null) return String(styleObj[camel]);
      }
      if (p === 'position') return 'relative';
      if (p === 'display') return 'flex';
      if (p === 'overflow' || p === 'overflowX' || p === 'overflowY' || p === 'overflow-x' || p === 'overflow-y')
        return 'visible';
      if (p === 'boxSizing' || p === 'box-sizing') return 'border-box';
      if (p === 'direction') return 'ltr';
      if (p === 'transform') return 'none';
      if (p === 'visibility') return 'visible';
      if (p === 'opacity') return '1';
      return '';
    },
    scrollTo(id, x, y, animated = false) {
      const rec = nodes.get(id);
      if (rec) {
        rec.scrollLeft = Number(x) || 0;
        rec.scrollTop = Number(y) || 0;
      }
      if (rec?.handle && typeof bn.scrollTo === 'function') bn.scrollTo(rec.handle, x, y, !!animated);
    },
    scrollIntoView(id, arg) {
      const rec = nodes.get(id);
      if (!rec) return;
      let block = 'start';
      let inline = 'nearest';
      let smooth = false;
      if (arg === false) {
        block = 'end';
      } else if (arg && typeof arg === 'object') {
        if (arg.block) block = arg.block;
        if (arg.inline) inline = arg.inline;
        smooth = arg.behavior === 'smooth';
      }
      const parseLen = (val, basis) => {
        if (!val || val === 'auto' || val === 'none') return 0;
        const s = String(val).trim();
        const calc = /^calc\(\s*([+-]?[\d.]+)%\s*([+-])\s*([+-]?[\d.]+)px\s*\)$/i.exec(s);
        if (calc) {
          const pct = (parseFloat(calc[1]) / 100) * basis;
          const px = parseFloat(calc[3]) * (calc[2] === '-' ? -1 : 1);
          return pct + px;
        }
        if (s.endsWith('%')) return (parseFloat(s) / 100) * basis;
        const n = parseFloat(s);
        return Number.isFinite(n) ? n : 0;
      };
      const alignAxis = (tStart, tEnd, vStart, vEnd, mode) => {
        if (mode === 'start') return tStart - vStart;
        if (mode === 'end') return tEnd - vEnd;
        if (mode === 'center') return (tStart + tEnd) / 2 - (vStart + vEnd) / 2;
        if (tStart < vStart && tEnd > vEnd) return 0;
        if (tStart >= vStart && tEnd <= vEnd) return 0;
        if (tStart < vStart) return tStart - vStart;
        if (tEnd > vEnd) return tEnd - vEnd;
        return 0;
      };
      const tr = this.getRect(id);
      let tTop = tr.y - parseLen(this.getComputedStyle(id, 'scroll-margin-top'), 0);
      let tBottom = tr.y + tr.height + parseLen(this.getComputedStyle(id, 'scroll-margin-bottom'), 0);
      let tLeft = tr.x - parseLen(this.getComputedStyle(id, 'scroll-margin-left'), 0);
      let tRight = tr.x + tr.width + parseLen(this.getComputedStyle(id, 'scroll-margin-right'), 0);

      let anc = rec.parent;
      while (anc) {
        const oy = this.getComputedStyle(anc.id, 'overflow-y');
        const ox = this.getComputedStyle(anc.id, 'overflow-x');
        const canY = oy === 'auto' || oy === 'scroll';
        const canX = ox === 'auto' || ox === 'scroll';
        if (canY || canX) {
          const ar = this.getRect(anc.id);
          const as = this.getScrollSize(anc.id);
          const ao = this.getScrollOffset(anc.id);
          const maxY = Math.max(0, as.height - ar.height);
          const maxX = Math.max(0, as.width - ar.width);
          const pt = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-top'), ar.height);
          const pb = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-bottom'), ar.height);
          const pl = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-left'), ar.width);
          const pr = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-right'), ar.width);
          const dy = canY && maxY > 0 ? alignAxis(tTop, tBottom, ar.y + pt, ar.y + ar.height - pb, block) : 0;
          const dx = canX && maxX > 0 ? alignAxis(tLeft, tRight, ar.x + pl, ar.x + ar.width - pr, inline) : 0;
          const nextY = Math.max(0, Math.min(maxY, ao.y + dy));
          const nextX = Math.max(0, Math.min(maxX, ao.x + dx));
          const appliedDy = nextY - ao.y;
          const appliedDx = nextX - ao.x;
          if (appliedDy !== 0 || appliedDx !== 0) {
            this.scrollTo(anc.id, nextX, nextY, smooth);
            tTop -= appliedDy;
            tBottom -= appliedDy;
            tLeft -= appliedDx;
            tRight -= appliedDx;
          }
        }
        anc = anc.parent;
      }
    },
    registerRefListener(id, key, fn = null) {
      const base = key.endsWith('capture') ? key.slice(0, -7) : key;
      if (!(base in EVENT_TO_MASK) && !MEDIA_EVENTS.has(base)) {
        throw new Error(`E_UNSUPPORTED: addEventListener("${base}") is not supported on native targets.`);
      }
      store.registerRefListener(id, key, fn);
    },
    unregisterRefListener: store.unregisterRefListener,
  };
}
