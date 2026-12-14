import type { ComponentType, ReactElement } from 'react';
import type {
  FireEventFn,
  NativeModuleMock,
  RoleQueryOptions,
  TestNode,
  TestQueries,
  TestRenderOptions,
  TestRenderResult,
  TextMatch,
  TextMatchOptions,
  WaitForOptions,
} from '@bake-native/core/host';

export type {
  FireEventFn,
  NativeModuleMock,
  RoleQueryOptions,
  TestNode,
  TestQueries,
  TestRenderOptions,
  TestRenderResult,
  TextMatch,
  TextMatchOptions,
  WaitForOptions,
};

export interface ReactTestRenderOptions extends TestRenderOptions {
  /** Optional React wrapper component (e.g. context providers) rendered around the tested element. */
  wrapper?: ComponentType<{ children?: any }>;
}

export type ReactRenderTarget = ReactElement | ComponentType<any>;

export declare function render(
  target: ReactRenderTarget,
  options?: ReactTestRenderOptions,
): TestRenderResult<ReactRenderTarget, ReactTestRenderOptions>;

export declare const screen: TestRenderResult<ReactRenderTarget, ReactTestRenderOptions>;
export declare function within(node: TestNode): TestQueries;
export declare const fireEvent: FireEventFn;
export declare function waitFor<T>(callback: () => T | Promise<T>, options?: WaitForOptions): Promise<T>;
export declare function flushMicrotasks(turns?: number): Promise<void>;
export declare function act<T>(callback: () => T | Promise<T>): Promise<T>;
export declare function cleanup(): void;
export declare function mockNativeModule<T extends Record<string, any>>(
  name: string,
  implementation: T | null,
): NativeModuleMock<T>;
export declare function restoreNativeMocks(): void;
export declare function emitHostEvent(name: string, payload?: unknown): void;
