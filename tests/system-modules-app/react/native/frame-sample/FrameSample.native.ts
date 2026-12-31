import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

export interface FrameSample extends NativeModule {
  readonly viewName: string;
}

export const FrameSample = NativeModuleRegistry.getEnforcing<FrameSample>('FrameSample');
