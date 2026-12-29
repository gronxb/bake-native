// AppInfo: the app's version, build number and id, and the device's model, name and OS.
//
//   import { AppInfo } from '../native/app-info/AppInfo.native';
//   useEffect(() => { setAbout(`${AppInfo.appVersion} (${AppInfo.buildNumber})`); }, []);
//
// The spec for AppInfo.ios.swift, AppInfo.mac.swift, AppInfo.kt (Android), app_info.rs (Windows)
// and AppInfo.web.ts. Every member is a constant, read once when the module is installed, on the JS
// thread (no UI framework calls).
//
// Read them in an effect or an event handler, never during the first render: the build-time bake
// has no native modules, and a value drawn into the first frame would be cached with the old
// value (the on-device frame cache key does not include them).
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

/** The running app and the device it runs on. Constants; null where the platform has no value. */
export interface AppInfo extends NativeModule {
  /**
   * The user-visible version: CFBundleShortVersionString (Apple), versionName (Android), the
   * executable's ProductVersion (Windows). Null on the web.
   */
  readonly appVersion: string | null;
  /**
   * The build number: CFBundleVersion (Apple), versionCode (Android), the last part of the
   * executable's file version (Windows). Null on the web.
   */
  readonly buildNumber: string | null;
  /**
   * The app's id: the bundle identifier (Apple), the applicationId (Android), the package family
   * name of a packaged app or else the executable's name (Windows). The page's origin on the web.
   */
  readonly bundleId: string | null;
  /**
   * The hardware model: `iPhone17,1` / `Mac15,3` (Apple, the simulator's simulated model),
   * Build.MODEL (Android), the BIOS SystemProductName (Windows). Null on the web.
   */
  readonly deviceModel: string | null;
  /**
   * The device's name. iOS 16 and later return the generic name (`iPhone`, `iPad`), as UIKit does
   * without Apple's user-assigned-device-name entitlement. The computer name on macOS and Windows,
   * Settings.Global.DEVICE_NAME on Android. Null on the web.
   */
  readonly deviceName: string | null;
  /** `iOS`, `iPadOS`, `macOS`, `Android`, `Windows`, or the browser's platform on the web. */
  readonly osName: string;
  /** The OS version: `18.2`, `15.1.1`, `15` (Android release), `10.0.26100`. Empty when unknown. */
  readonly osVersion: string;
  /** Android's Build.VERSION.SDK_INT. Null on other platforms and hosts without this constant. */
  readonly androidApiLevel: number | null;
}

export const AppInfo = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<AppInfo>('AppInfo', {
  nullIfMissing: ['androidApiLevel'],
});

declare module '@bake-native/core' {
  interface NativeModules {
    AppInfo: AppInfo;
  }
}
