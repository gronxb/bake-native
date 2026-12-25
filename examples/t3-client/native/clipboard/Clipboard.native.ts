// Clipboard: the system clipboard as plain text, named after the web's `navigator.clipboard`.
//
//   import { Clipboard } from '../native/clipboard/Clipboard.native';
//   await Clipboard.writeText('hello');
//   const text = await Clipboard.readText();
//
// The spec: the one source of truth for every implementation next to it (Clipboard.ios.swift,
// Clipboard.mac.swift, Clipboard.kt, clipboard.rs, Clipboard.web.ts). The build generates the glue
// from it. Errors: E_PERMISSION (the user or the OS did not allow it), E_FAILED.
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

/** The system clipboard as plain text. */
export interface Clipboard extends NativeModule {
  /** Replaces the clipboard's contents with `text`. */
  writeText(text: string): Promise<void>;
  /**
   * The clipboard's text, or null when it holds none.
   * @throws E_PERMISSION the user did not allow pasting from other apps
   */
  readText(): Promise<string | null>;
}

export const Clipboard = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Clipboard>('Clipboard');

declare module '@bake-native/core' {
  interface NativeModules {
    Clipboard: Clipboard;
  }
}
