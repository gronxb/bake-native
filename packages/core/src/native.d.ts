// Types for `@bake-native/core`. Module members are added by the declarations `bake native types`
// generates from the host's schema (they augment `NativeModules` / `HostEvents`).

/** Installed native modules, augmented by the app or generated declarations. */
export interface NativeModules {}

/**
 * What a module spec (`<Name>.native.ts`, docs/design/native-module-specs.md) extends:
 * `export interface Clipboard extends NativeModule { readText(): Promise<string | null> }`.
 * Add `export const Clipboard = NativeModuleRegistry.getEnforcing<Clipboard>('Clipboard');`
 * to import the module directly from its spec (`import { Clipboard } from '../native/clipboard/Clipboard.native'`);
 * `bake build` generates each host's contract from the spec.
 */
export interface NativeModule {}

/** The web implementation has a definition. Spec interfaces keep their empty marker above. */
declare abstract class WebModule {
  abstract definition(): ModuleDefinition;
}
export declare const NativeModule: typeof WebModule;

export declare class ModuleDefinition<Members = {}> {
  constructor(name: string);
  readonly name: string;
  readonly members: Members;
  function<Key extends string, Args extends unknown[], Result>(
    name: Key,
    call: (...args: Args) => Result,
  ): ModuleDefinition<Members & Record<Key, (...args: Args) => Result>>;
  asyncFunction<Key extends string, Args extends unknown[], Result>(
    name: Key,
    call: (...args: Args) => Result,
  ): ModuleDefinition<Members & Record<Key, (...args: Args) => Promise<Awaited<Result>>>>;
}

/**
 * The base of a native view's spec (`<Name>.native.ts` in native/views): props are optional
 * fields, events `onX(event: T): void`, commands methods returning a Promise
 * (docs/design/native-views.md). Never implemented in JS: `bake native view gen` generates the
 * component and the platform bases from it.
 */
export interface NativeView {}
/** An integer (a JS number with an integer check): Swift `Int`, Kotlin `Long`, Rust `i64` in a spec. */
export type Int = number;

/**
 * What an event of a spec returns: `onChange(listener: (value: T) => void): Unsubscribe`. Calling it
 * removes that listener (twice does nothing). The native source runs while at least one listener of
 * the event is subscribed, once however many there are.
 */
export type Unsubscribe = () => void;

/** Host ⇄ JS events by name, augmented by apps: `interface HostEvents { deeplink: string }`. */
export interface HostEvents {
  [name: string]: unknown;
}

/** An error thrown (sync) or rejected (async) by a native function. */
export interface NativeError extends Error {
  code: 'E_ARGUMENT' | 'E_NATIVE' | 'E_UNAVAILABLE' | 'E_UNKNOWN_MODULE' | 'E_UNKNOWN_FUNCTION' | (string & {});
}

export interface NativeModuleOptions {
  /**
   * Behavior when the host does not install this module.
   * - `'throw'` (default): fail closed at build time and throw synchronously at runtime.
   * - `'noop'`: return a safe no-op proxy on unsupported targets (only valid for specs with sync `void` methods and `onX` events).
   */
  readonly unsupported?: 'throw' | 'noop';
  /** Nullable constants absent from older hosts read as null on this handle. */
  readonly nullIfMissing?: readonly string[];
}

/** T describes the host API for TypeScript. Neither lookup validates its signatures. */
export declare const NativeModuleRegistry: {
  /** Returns null if the host has no such module. */
  get<T extends NativeModule>(name: string): T | null;
  /** Throws synchronously if the host has no such module, or returns a no-op proxy when `unsupported: 'noop'`. */
  getEnforcing<T extends NativeModule>(name: string, options?: NativeModuleOptions): T;
};
/** Caller-supplied return type, including `Promise<T>` for asynchronous members. */
export declare function invoke<T = unknown>(module: string, method: string, ...args: unknown[]): T;
export declare function hasNative(path: string): boolean;
export declare function registerWebModule(module: WebModule): void;
export declare function registerWebModule<K extends keyof NativeModules>(
  name: K,
  impl: Partial<NativeModules[K]>,
): void;
export declare function registerWebModule(name: string, impl: Record<string, unknown>): void;

export declare const host: {
  on<K extends keyof HostEvents & string>(name: K, handler: (payload: HostEvents[K]) => void): () => void;
  /** Removed: JS -> native goes through a native module (`NativeModuleRegistry.getEnforcing`). */
  emit?: never;
  readonly props: Record<string, unknown>;
};
