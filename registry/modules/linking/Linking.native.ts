// Linking: open URLs in other apps (or the browser), and the URL the app was opened with.
//
//   import { host } from '@bake-native/core';
//   import { Linking } from '../native/linking/Linking.native';
//   await Linking.openURL('https://bake-native.com');
//   const first = await Linking.getInitialURL();
//   const off = host.on('url', (url) => route(url));   // URLs received while running
//   await Linking.openSettings();                       // after the user denied a permission
//
// The spec for Linking.ios.swift, Linking.mac.swift, Linking.kt (Android: ACTION_VIEW intents),
// linking.rs (Windows) and Linking.web.ts. `javascript:`, `data:`, `blob:`, `about:` and `file:`
// URLs are refused (E_ARGUMENT). URLs received while the app runs are the host event `url` on every host.
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

/**
 * Opens URLs in other apps and tells the URL the app was opened with. URLs received while the app
 * runs reach JS as the host event `url`.
 */
export interface Linking extends NativeModule {
  /**
   * Opens `url` with the app that handles it.
   * @throws E_ARGUMENT not an absolute URL, or a `javascript:`, `data:`, `blob:`, `about:` or `file:` URL
   * @throws E_UNAVAILABLE no app handles the URL
   */
  openURL(url: string): Promise<void>;
  /** Whether some app can open `url`. */
  canOpenURL(url: string): Promise<boolean>;
  /** The URL that launched the app, or null. */
  getInitialURL(): Promise<string | null>;
  /** The URL that launched the app, synchronously (null when the host cannot tell synchronously). */
  getInitialURLSync(): string | null;
  /**
   * Opens the system settings for this app, where the user turns its permissions back on. iOS:
   * the app's page in Settings; Android: the app's details screen; macOS: Privacy & Security;
   * Windows: the app's settings page when packaged (MSIX), Privacy & security otherwise.
   * @throws E_UNAVAILABLE the host has no settings page to open (web)
   */
  openSettings(): Promise<void>;
  /**
   * Opens the system's notification settings for this app (iOS, Android), or the system
   * notification settings (macOS, Windows).
   * @throws E_UNAVAILABLE the host has no settings page to open (web)
   */
  openNotificationSettings(): Promise<void>;
}

export const Linking = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Linking>('Linking');

declare module '@bake-native/core' {
  interface NativeModules {
    Linking: Linking;
  }
}
