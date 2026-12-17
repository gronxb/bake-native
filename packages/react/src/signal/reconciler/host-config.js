// react-reconciler@0.34.0 hostConfig factory (mutation + hydration hooks).

import React from 'react';
import { DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js';
import { TAG_ID, TEXT_TAG_SET, resolveTag } from '@bake-native/core/host';
import { NO_CONTEXT, isFlatTextChildren } from './constants.js';
import { getDomElement } from './dom-element.js';
import { unregisterHandlers } from './handlers.js';
import { linkHydrationChildren } from './layout-hydration.js';
import { applyInitialOrHydratedProps, applyUpdatedProps } from './props.js';

const HostTransitionContext = React.createContext(null);

export function createHostConfig({
  state,
  domContext,
  getBn,
  getPriority,
  setPriority,
  flushLayoutListeners,
  scheduleHydrationCommit,
}) {
  return {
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
      return getDomElement(instance, domContext);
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
      setPriority(newPriority);
    },
    getCurrentUpdatePriority() {
      return getPriority();
    },
    resolveUpdatePriority() {
      const current = getPriority();
      return current !== NoEventPriority ? current : DefaultEventPriority;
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
      const meta = state.getMeta(handle);
      meta.kind = tagId;
      meta.customType = customType;
      applyInitialOrHydratedProps(state, bn, handle, type, props);
      return handle;
    },

    createTextInstance(text) {
      const bn = getBn();
      const handle = bn.create(TAG_ID.span);
      const meta = state.getMeta(handle);
      meta.kind = TAG_ID.span;
      meta.tagName = 'span';
      state.ensureKey(bn, handle, meta);
      bn.text(handle, text);
      meta.text = text;
      return handle;
    },

    appendInitialChild(parent, child) {
      state.parentOf.set(child, parent);
      getBn().insert(parent, child, null);
    },
    finalizeInitialChildren() {
      return false;
    },

    appendChild(parent, child) {
      state.parentOf.set(child, parent);
      getBn().insert(parent, child, null);
    },
    appendChildToContainer(container, child) {
      state.parentOf.set(child, container.root);
      getBn().insert(container.root, child, null);
    },
    insertBefore(parent, child, beforeChild) {
      state.parentOf.set(child, parent);
      getBn().insert(parent, child, beforeChild);
    },
    insertInContainerBefore(container, child, beforeChild) {
      state.parentOf.set(child, container.root);
      getBn().insert(container.root, child, beforeChild);
    },
    removeChild(parent, child) {
      unregisterHandlers(state, child);
      getBn().remove(parent, child);
    },
    removeChildFromContainer(container, child) {
      unregisterHandlers(state, child);
      getBn().remove(container.root, child);
    },
    clearContainer(container) {
      for (const k of state.hydratedKeys) {
        const h = state.handleByKey.get(k);
        if (h) {
          state.layoutEntries.delete(h);
          state.parentOf.delete(h);
        }
        state.handlersByKey.delete(k);
        state.handleByKey.delete(k);
      }
      state.hydratedKeys.clear();
      getBn().clear(container.root);
    },

    commitUpdate(instance, type, prevProps, nextProps) {
      applyUpdatedProps(state, getBn(), instance, type, prevProps, nextProps);
    },
    commitTextUpdate(textInstance, oldText, newText) {
      if (oldText !== newText) {
        const meta = state.getMeta(textInstance);
        getBn().text(textInstance, newText);
        meta.text = newText;
      }
    },
    resetTextContent(instance) {
      const meta = state.getMeta(instance);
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
      unregisterHandlers(state, instance);
      const meta = state.metaByHandle.get(instance);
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
      return linkHydrationChildren(state, getBn(), tree.children, container.root);
    },
    getFirstHydratableChild(parentInstance) {
      const meta = state.metaByHandle.get(parentInstance);
      return meta ? meta.firstChild : null;
    },
    getNextHydratableSibling(instance) {
      const meta = state.metaByHandle.get(instance);
      return meta ? meta.nextSibling : null;
    },
    canHydrateInstance(instance, type) {
      const tagId = resolveTag(type);
      const meta = state.metaByHandle.get(instance);
      return meta && meta.kind === tagId ? instance : null;
    },
    canHydrateTextInstance(instance) {
      const meta = state.metaByHandle.get(instance);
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
      const meta = state.getMeta(instance);
      meta._hydratedProps = props;
      return true;
    },
    hydrateTextInstance(textInstance, text) {
      const bn = getBn();
      const meta = state.getMeta(textInstance);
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
      applyInitialOrHydratedProps(state, bn, instance, type, props);
      const meta = state.metaByHandle.get(instance);
      if (meta && meta.key !== undefined) state.hydratedKeys.add(meta.key);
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
      const meta = state.metaByHandle.get(instance);
      return meta ? `kind(${meta.kind})` : 'unknown';
    },
    validateHydratableInstance() {},
    validateHydratableTextInstance() {},
  };
}
