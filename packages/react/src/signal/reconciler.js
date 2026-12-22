// BakeNative React reconciler entrypoint (direct __bn.* NativeState handles, zero BakeBuffer).
// Targets react@19.3.1 + react-reconciler@0.34.0.

import React from 'react';
import { RootContext } from '../root-context.js';
import { DirectHost } from '../host-target.js';
import Reconciler from 'react-reconciler';
import {
  ConcurrentRoot,
  DefaultEventPriority,
  DiscreteEventPriority,
  NoEventPriority,
} from 'react-reconciler/constants.js';
import { createHydrationDiagnostics, documentRoot, mountRootLifetime } from '@bake-native/core/host';
import { validateHydrationStrategy } from './reconciler/constants.js';
import { createDispatcher } from './reconciler/dispatch.js';
import { createHostConfig } from './reconciler/host-config.js';
import { createLayoutAndCommitScheduler } from './reconciler/layout-hydration.js';
import { createRendererState } from './reconciler/state.js';

export { validateHydrationStrategy };

export function createRenderer(bnOverride) {
  const withHost = (element, lifetime) =>
    React.createElement(
      DirectHost,
      { value: true },
      lifetime === documentRoot() ? element : React.createElement(RootContext, { value: lifetime }, element),
    );
  const getBn = () => {
    const bn = bnOverride || globalThis.__bn;
    if (!bn) throw new Error('BakeNative: globalThis.__bn is not installed');
    return bn;
  };

  let currentUpdatePriority = NoEventPriority;
  const getPriority = () => currentUpdatePriority;
  const setPriority = (nextPriority) => {
    currentUpdatePriority = nextPriority;
  };

  const state = createRendererState();
  let reconciler;

  function flushSyncWorkCompat(fn) {
    if (typeof reconciler.flushSyncFromReconciler === 'function') {
      return reconciler.flushSyncFromReconciler(fn);
    }
    if (typeof reconciler.flushSync === 'function') return reconciler.flushSync(fn);
    return fn();
  }

  const { flushLayoutListeners, scheduleHydrationCommit } = createLayoutAndCommitScheduler({
    state,
    getBn,
    getPriority,
    setPriority,
    defaultEventPriority: DefaultEventPriority,
    flushSyncWork: flushSyncWorkCompat,
  });

  const domContext = {
    state,
    getBn,
    scheduleHydrationCommit,
  };

  const hostConfig = createHostConfig({
    state,
    domContext,
    getBn,
    getPriority,
    setPriority,
    flushLayoutListeners,
    scheduleHydrationCommit,
  });

  reconciler = Reconciler(hostConfig);

  function defaultErrorHandler(err) {
    if (typeof globalThis.__bnOnError === 'function') {
      globalThis.__bnOnError(err);
      return;
    }
    if (typeof console !== 'undefined' && console.error) console.error(err);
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
    const lifetime = mountRootLifetime();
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
        reconciler.updateContainerSync(withHost(element, lifetime), fiberRoot, null, null);
        reconciler.flushSyncWork();
      },
      lifetime,
      unmount() {
        lifetime.dispose();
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
    const diagnostics = createHydrationDiagnostics();
    state.hydrationDiagnostics = diagnostics;
    state.hydrationUnclaimed = 0;
    const lifetime = mountRootLifetime();
    let fiberRoot;
    try {
      currentUpdatePriority = DiscreteEventPriority;
      fiberRoot = reconciler.createHydrationContainer(
        withHost(element, lifetime),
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
      if (state.hydrationDiagnostics) {
        if (state.hydrationUnclaimed > 0) {
          state.hydrationDiagnostics.recordUnclaimedNodes(state.hydrationUnclaimed);
        }
        state.hydrationDiagnostics.finish();
      }
    } catch (e) {
      lifetime.dispose();
      defaultErrorHandler(e);
      throw e;
    } finally {
      state.hydrationDiagnostics = null;
      state.hydrationUnclaimed = 0;
      currentUpdatePriority = prevPriority;
    }

    return {
      hydrated: true,
      render(nextElement) {
        reconciler.updateContainerSync(withHost(nextElement, lifetime), fiberRoot, null, null);
        reconciler.flushSyncWork();
      },
      lifetime,
      unmount() {
        lifetime.dispose();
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

  const dispatch = createDispatcher({
    state,
    domContext,
    getPriority,
    setPriority,
    flushSyncWork: flushSyncWorkCompat,
    flushLayoutListeners,
  });

  return {
    createRoot,
    hydrateRoot,
    dispatch,
    flushLayoutListeners,
    reconciler,
    getActiveHandlerCount: () => state.handlersByKey.size,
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
