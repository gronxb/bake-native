// Lifecycle: read and observe foreground, inactive and background app lifecycle transitions.
//
//   import { Lifecycle } from '../native/lifecycle/Lifecycle.native';
//   const current = Lifecycle.getState();
//   const stop = Lifecycle.onStateChange((next) => console.log('state:', next));
//
// The spec for Lifecycle.ios.swift, Lifecycle.mac.swift, Lifecycle.kt (Android), lifecycle.rs
// (Windows) and Lifecycle.web.ts.
//
// Call getState() in an effect or event handler, never during initial render: the build-time bake
// has no native modules, and a state read during the first render would be baked with a stale value.
import { NativeModuleRegistry, type NativeModule, type Unsubscribe } from '@bake-native/core';

/** High-level foreground/background state of the host application. */
export type AppLifecycleState = 'active' | 'inactive' | 'background';

/** App lifecycle state reader and change stream. */
export interface Lifecycle extends NativeModule {
  /**
   * Returns the current app lifecycle state synchronously.
   * Call in an effect or event handler, never during initial render.
   */
  getState(): AppLifecycleState;
  /** Subscribes to app lifecycle state changes; call the returned function to unsubscribe. */
  onStateChange(listener: (state: AppLifecycleState) => void): Unsubscribe;
}

export const Lifecycle = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Lifecycle>('Lifecycle');

declare module '@bake-native/core' {
  interface NativeModules {
    Lifecycle: Lifecycle;
  }
}
