import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

/** The screen's service defines its routes and performs navigation on the main thread. */
export interface BakeNativeScreen extends NativeModule {
  push(route: string, template: string, screenArguments: Record<string, Record<string, unknown>>): void;
  replace(route: string, template: string, screenArguments: Record<string, Record<string, unknown>>): void;
  stack(id: string, action: string, payload: Record<string, unknown>): void;
  pop(): void;
  reset(): void;
  postponeEnterTransition(): void;
  startPostponedEnterTransition(): void;
}

export const BakeNativeScreen = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<BakeNativeScreen>('BakeNativeScreen');
