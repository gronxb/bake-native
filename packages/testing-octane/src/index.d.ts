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

export type OctaneComponent = (...args: any[]) => any;

export declare function render(
  Component: OctaneComponent,
  options?: TestRenderOptions,
): TestRenderResult<OctaneComponent, TestRenderOptions>;

export declare const screen: TestRenderResult<OctaneComponent, TestRenderOptions>;
export declare function within(node: TestNode): TestQueries;
export declare const fireEvent: FireEventFn;
export declare function waitFor<T>(callback: () => T | Promise<T>, options?: WaitForOptions): Promise<T>;
export declare function flushMicrotasks(turns?: number): Promise<void>;
export declare function cleanup(): void;
export declare function mockNativeModule<T extends Record<string, any>>(
  name: string,
  implementation: T | null,
): NativeModuleMock<T>;
export declare function restoreNativeMocks(): void;
export declare function emitHostEvent(name: string, payload?: unknown): void;

/** Minimal Vite / Vitest plugin that compiles `.tsrx` files to `octane/universal/native` for component tests. */
export declare function octaneTestPlugin(): {
  name: string;
  enforce: 'pre';
  config(): Record<string, unknown>;
  resolveId(source: string): string | null;
  load(id: string): string | null;
  transform(code: string, id: string): Promise<{ code: string; map: unknown } | null>;
};
