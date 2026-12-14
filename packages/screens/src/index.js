import { hasNative, NativeModuleRegistry } from '@bake-native/core';
import { activeTabDriver } from './tab-driver.js';
import { transitionId } from './stack.js';

export { createScreenHost } from './stack.js';

/** Whether the host installed navigation for this screen. */
export function hasNativeScreens() {
  return hasNative('BakeNativeScreen');
}

/** Open a screen owned by the current service. */
export function pushScreen(route, { template = 'default', context = {}, replaceAnimation, params = {} } = {}) {
  const safeContext = context && typeof context === 'object' ? context : {};
  const wireContext = replaceAnimation !== undefined ? { ...safeContext, replaceAnimation } : safeContext;
  NativeModuleRegistry.get('BakeNativeScreen')?.push(route, template, { context: wireContext, params });
}

/** Replace the top screen owned by the current service with a single native transition. */
export function replaceScreen(route, { template = 'default', context = {}, replaceAnimation, params = {} } = {}) {
  const safeContext = context && typeof context === 'object' ? context : {};
  const wireContext = replaceAnimation !== undefined ? { ...safeContext, replaceAnimation } : safeContext;
  const mod = NativeModuleRegistry.get('BakeNativeScreen');
  if (typeof mod?.replace === 'function') mod.replace(route, template, { context: wireContext, params });
  else mod?.push(route, template, { context: wireContext, params });
}

/** Close the current screen. The host owns the native stack. */
export function popScreen() {
  NativeModuleRegistry.get('BakeNativeScreen')?.pop();
}

/** Hold a pending enter and return a release scoped to this visit. */
export function postponeEnterTransition() {
  const tab = activeTabDriver();
  if (tab) return tab.hold();
  const ticket = transitionId();
  NativeModuleRegistry.get('BakeNativeScreen')?.postponeEnterTransition();
  return () => {
    if (transitionId() === ticket) startPostponedEnterTransition();
  };
}

/** Ask the host to run the postponed enter transition once the target is laid out. */
export function startPostponedEnterTransition() {
  const tab = activeTabDriver();
  if (tab) return tab.release();
  NativeModuleRegistry.get('BakeNativeScreen')?.startPostponedEnterTransition();
}
