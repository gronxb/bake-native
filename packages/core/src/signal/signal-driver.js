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
  STYLE_KEY,
  TAG_ID,
  CUSTOM_TYPE,
  resolveSignalTag,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_UNSET,
} from './style-keys.js';
import { isSwiftTag } from './tags.js';
import { createPropertyWriter, collectText, resetHandleProps } from './properties.js';
import { createNodeStore } from './node-store.js';
import { createElementCommands } from './element-commands.js';
import { createHydrationAdoptionSession } from './hydration-diagnostics.js';
import { createLater, deferReports } from './commit-reports.js';
import { createCommitScheduler } from './commit-scheduler.js';
import { createDirectMutations } from './direct-mutations.js';
import { bindOverlayClose } from './overlay-close.js';
import { createEventDispatcher, EVENT_TO_MASK, MEDIA_EVENTS } from './events.js';
import { isCheckableRec, isTextFieldRec } from './input-props.js';
import { isControlLabel } from './focus-tree.js';
import { composeBakeTransformMatrix } from './style-values.js';
import { createSubtrees } from './subtrees.js';
import { insertNative, reportRefused, restoreViewState } from './host-tree.js';
import { swiftUiTag } from './swift-ui.js';

export { composeBakeTransformMatrix };

// Text fields report focus and blur for ancestor listeners and document.activeElement
// even when the field has no handler of its own.
const TEXT_FIELD_MASK = HANDLER_FOCUS | HANDLER_BLUR;

function defaultHandlers(rec) {
  if (rec.type === 'swiftui-button' || isControlLabel(rec) || isCheckableRec(rec)) return EVENT_TO_MASK.click;
  return isTextFieldRec(rec) ? TEXT_FIELD_MASK : 0;
}

export function createSignalSession(bn, opts = {}) {
  const rootHandle = bn.root();
  const store = createNodeStore(bn, rootHandle, updateHandlerMask);
  const { nodes, byKey, rootRec } = store;
  const subtrees = createSubtrees(bn, store.clearHandle, handlePortalAttach, handlePortalDetach);
  const webProbeTags = bn.webProbeTags;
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
    if (!claimed) insertNative(bn, rootRec.handle, h, adoption?.nextUnclaimedHandle(rootRec.handle));
    return (portalRootRec = { handle: h, children: [] });
  }

  function clearSubtreeHandles(rec) {
    if (rec.handle && !rec.destroyed) {
      store.clearHandle(rec);
      resetHandleProps(rec);
      if (rec.modalOpen) {
        overlayClose.modal(rec, false);
        rec.modalOpen = false;
      }
      if (events.activeElementId === rec.id) events.activeElementId = null;
    }
    rec.portalMounted = false;
    rec.renderedText = undefined;
    rec.wasCollapsedText = false;
    for (let i = 0; i < rec.children.length; i++) {
      clearSubtreeHandles(rec.children[i]);
    }
  }

  // Removed nodes that still hold their handles.
  const removed = [];

  /** Takes a node off the native screen. The core never takes it back: see `releaseRemoved`. */
  function removeNative(parentRec, rec) {
    // What was in a destroyed node left the screen with it.
    if (!rec.handle || !parentRec.handle || parentRec.destroyed || rec.portalHost) return;
    bn.remove(parentRec.handle, rec.handle);
    unmountPortalsInSubtree(rec);
    removed.push(rec);
  }

  /** Removed nodes let go of their handles before anything can use them again. Most are destroyed by then. */
  function releaseRemoved() {
    for (let i = 0; i < removed.length; i++) clearSubtreeHandles(removed[i]);
    removed.length = 0;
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
  const { dirtySelects, flushDirtySelects, applyProps, applySimpleStyleDirect } = createPropertyWriter(
    bn,
    store.bindToggle,
    subtrees,
    (rec, open, props) => overlayClose.modal(rec, open, props),
    () => nodes.get(events.activeElementId)?.handle,
  );
  const later = createLater();
  const scheduler = createCommitScheduler(bn, (key) => events.schedulePostBatchFlush(key), later);
  const { scheduleDirectCommit, hasPendingChanges } = scheduler;
  const events = createEventDispatcher(bn, nodes, byKey, rootRec, scheduleDirectCommit, scheduleAfterCommit, later);
  const overlayClose = bindOverlayClose(events);
  const { layoutListeners, ariaModalNodes, removeCloseForNode } = events;

  const tree = bn.takeHydrationTree?.();
  let adoption = tree && createHydrationAdoptionSession(bn, rootHandle, tree.children);
  const setText = (h, s) => (adoption?.recordText(h, s), bn.text(h, s));
  let adoptedCount = 0;
  globalThis.__bakeAdopting = Boolean(adoption);
  // Keep both behind the same frame boundary while the first commit adopts the screen.
  function scheduleAfterCommit(callback) {
    if (adoptedCount && globalThis.__bakeAdopting) requestAnimationFrame(() => callback());
    else queueMicrotask(callback);
  }

  function isLeafTextContainer(rec) {
    return rec.kind === TAG_ID.Text && rec.type !== '#text';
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
      parentRec.customTypeId === CUSTOM_TYPE.Select ||
      parentRec.type === 'swiftui-toggle' ||
      (parentRec.type === 'swiftui-button' && parentRec.buttonLabelHandle)
    )
      return;
    const children = parentRec.children;
    if (parentRec.wasCollapsedText) {
      setText(parentRec.handle, '');
      parentRec.wasCollapsedText = false;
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
          insertNative(bn, parentRec.handle, claimed, before ?? adoption?.nextUnclaimedHandle(parentRec.handle));
        }
      } else if (leader.renderedText !== text) {
        setText(leader.handle, text);
        leader.renderedText = text;
      }
    }
  }

  function syncParentLeafText(parentRec) {
    if (!parentRec) return;
    if (subtrees.invalidate(parentRec)) return;
    if (parentRec.parent?.customTypeId === CUSTOM_TYPE.Select) {
      dirtySelects.add(parentRec.parent);
      return;
    }
    if (!parentRec.handle) return;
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
    if (parentRec.hadTextChild) syncTextRuns(parentRec);
  }

  function materializeSubtree(rec, parentRec, beforeRec) {
    if (subtrees.isChildType(rec.type)) {
      throw new Error('BakeNative fail-closed: ' + rec.type + ' requires a serialized host');
    }
    if (rec.type === '#text' && parentRec) {
      if (parentRec.type === 'swiftui-toggle' || (parentRec.type === 'swiftui-button' && parentRec.buttonLabelHandle)) {
        return;
      }
      if (parentRec.parent?.customTypeId === CUSTOM_TYPE.Select) {
        dirtySelects.add(parentRec.parent);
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
        if (rec.kind === TAG_ID.Custom) {
          claimed = bn.createCustom(rec.customTypeId);
        } else {
          claimed = bn.create(rec.kind);
        }
        isNew = true;
      }
      store.bindHandle(rec, claimed);
      // Initial props can open a modal, which requires a connected native handle.
      const next = isNew ? (before ?? adoption?.nextUnclaimedHandle(parentRec.handle)) : null;
      const refused = isNew && bn.insert(parentRec.handle, claimed, next);
      if (refused) reportRefused(refused);
      applyProps(rec, rec.props || {}, true, adoption);
      if (rec.hiddenState || rec.controlValue !== undefined || rec.lastChecked !== undefined) restoreViewState(bn, rec);
      if (rec.props.autoFocus && isTextFieldRec(rec)) events.pendingAutoFocus.push(rec);
      if (rec.handlerMask) {
        bn.handlers(claimed, rec.handlerMask);
        if (rec.toggleSwitchHandle) bn.handlers(rec.toggleSwitchHandle, rec.handlerMask);
      } else if (rec.customTypeId >= 100 && typeof bn.handlers === 'function') {
        bn.handlers(claimed, HANDLER_LAYOUT);
      }
      if (!isNew && leafText && !collapseLeafText && rec.lastInlineText === undefined) {
        // A baked leaf stores text on the parent itself. Pruning children cannot clear it.
        setText(rec.handle, '');
      }
    } else {
      // A move. The core takes the node from its old place, with its views and everything in it.
      insertNative(bn, parentRec.handle, rec.handle, before ?? adoption?.nextUnclaimedHandle(parentRec.handle));
      return;
    }

    if (subtrees.isRoot(rec)) {
      if (rec.portals?.length) {
        for (let i = 0; i < rec.portals.length; i++) {
          materializePortal(rec, rec.portals[i]);
        }
      }
      return;
    }
    if (rec.customTypeId === CUSTOM_TYPE.Select) {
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
            if (isNew) insertNative(bn, rec.handle, claimed, adoption?.nextUnclaimedHandle(rec.handle));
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

  function holdsViews(rec) {
    return rec.handle && !rec.subtreeRoot && !subtrees.isRoot(rec) && rec.customTypeId !== CUSTOM_TYPE.Select;
  }

  function attachSubtree(parentRec, childRec, beforeRec) {
    const oldParent = childRec.parent;
    if (oldParent) {
      // A text is built again with its run, and a parent without native children takes no view.
      if (childRec.type === '#text' || !holdsViews(parentRec)) {
        removeNative(oldParent, childRec);
        releaseRemoved();
      }
      const oldIdx = oldParent.children.indexOf(childRec);
      if (oldIdx >= 0) oldParent.children.splice(oldIdx, 1);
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
    if (parentRec.customTypeId === CUSTOM_TYPE.Select) {
      dirtySelects.add(parentRec);
      return;
    }

    // Defer native handle creation/adoption until parent is connected to the live root!
    // This guarantees top-down pre-order adoption with viewsCreatedOnAdopt === 0.
    if (!parentRec.handle) return;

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
        if (rec.kind === TAG_ID.Slider && evType === 'valuechange') {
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
    if (removed.length && c.op !== 'remove' && c.op !== 'destroy') releaseRemoved();
    switch (c.op) {
      case 'create':
      case 'recreate': {
        const type = webProbeTags?.get(c.type) ?? c.type;
        const props = c.props || {};
        const { tag: kind, customTypeId } = subtrees.isChildType(type)
          ? { tag: null, customTypeId: 0 }
          : isSwiftTag(type)
            ? swiftUiTag(type, subtrees.useNativeSwiftUi)
            : resolveSignalTag(type === '#text' ? 'Text' : type, props);
        const prev = c.op === 'recreate' ? nodes.get(c.id) : null;
        const parent = prev?.parent;
        let nextSibling = null;
        if (prev) {
          if (parent) {
            const idx = parent.children.indexOf(prev);
            if (idx >= 0) {
              nextSibling = parent.children[idx + 1] || null;
              parent.children.splice(idx, 1);
            }
            removeNative(parent, prev);
            releaseRemoved();
          }
          retireNode(prev);
        }
        const rec = store.create(c.id, type, props, kind, customTypeId, prev);
        rec.handlerMask |= defaultHandlers(rec);
        if (rec.listeners?.has('layout') || rec.listeners?.has('parentlayout')) layoutListeners.add(rec);
        if (props['data-bake-level'] == null && String(props['aria-modal']) === 'true') ariaModalNodes.add(rec);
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
        if (child.modalOpen) overlayClose.modal(child, true, child.props);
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
        removeNative(parent, child);
        if (subtrees.detach(parent, child)) break;
        if (parent.customTypeId === CUSTOM_TYPE.Select) {
          dirtySelects.add(parent);
        } else {
          syncParentLeafText(parent);
        }
        break;
      }
      case 'destroy': {
        const rec = nodes.get(c.id);
        if (!rec) break;
        if (rec.parent) removeNative(rec.parent, rec);
        retireNode(rec);
        if (events.activeElementId === c.id) events.activeElementId = null;
        if (rec.parent) {
          const idx = rec.parent.children.indexOf(rec);
          if (idx >= 0) rec.parent.children.splice(idx, 1);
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
          if (nextProps['data-bake-level'] == null && String(nextProps['aria-modal']) === 'true')
            ariaModalNodes.add(rec);
          else ariaModalNodes.delete(rec);
          applyProps(rec, nextProps, false, adoption);
          if (rec.kind === TAG_ID.View || rec.kind === TAG_ID.Text) updateHandlerMask(rec);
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
            rec[evType === 'layout' ? 'lastLayout' : 'lastParentLayout'] = null;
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
      cmds.every((c) => c.op === 'update' && direct.hasTranslation(c.props));
    let needsCommit = !onlyTranslations;
    if (Array.isArray(cmds)) {
      for (let i = 0; i < cmds.length; i++) {
        const command = cmds[i];
        if (onlyTranslations && direct.tryTranslate(command)) continue;
        applyCommand(command);
        needsCommit = true;
      }
    }
    if (removed.length) releaseRemoved();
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

  const direct = createDirectMutations({
    bn,
    nodes,
    scheduler,
    applySimpleStyleDirect,
    isLeafTextContainer,
    syncParentLeafText,
    subtrees,
  });

  return {
    bn,
    nodes,
    byKey,
    rootRec,
    ...events.api,
    dispatchFromNative: deferReports(later, byKey, overlayClose.dispatch),
    /** Call when retiring this session and its native host. */
    dispose() {
      scheduler.dispose();
      this.disposeVisibility?.();
      overlayClose.dispose();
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
    applyBatch,
    ...direct.api,
    commitDirect: scheduler.commitDirect,
    hasPendingChanges: scheduler.hasPendingChanges,
    scheduleDirectCommit,
    ...createElementCommands({ bn, nodes, byKey, rootRec, scheduleDirectCommit }),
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
