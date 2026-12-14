import type { BakeViteOptions } from './vite-config.ts';

/** A platform a BakeNative app builds for. */
export type BakeTarget = 'web' | 'ios' | 'android' | 'mac' | 'windows';

/** Destination path inside the app -> relative file or directory path from bake.config.ts. */
export type BakeResources = Readonly<Record<string, string>>;

/** 2D Finder layout coordinate in points: `[x, y]`. */
export type BakePoint = readonly [x: number, y: number];

/** macOS `.dmg` drag-to-Applications disk image settings. */
export interface BakeDmgInstaller {
  /** Mounted volume label. Defaults to `app.name` (or the executable name). */
  volumeName?: string;
  /** Optional relative `.png` or `.tiff` background image for a styled drag-to-Applications window. */
  background?: string;
  /** Finder window position and size in points (defaults to 600×400 when layout options are given). */
  window?: { x?: number; y?: number; width: number; height: number };
  /** Icon size in points (default: 128). */
  iconSize?: number;
  /** Icon label font size in points (default: 13). */
  textSize?: number;
  /** App icon center `[x, y]` inside the DMG window. */
  appPosition?: BakePoint;
  /** `/Applications` link center `[x, y]` inside the DMG window. */
  applicationsPosition?: BakePoint;
}

/** Configured `mac` entry inside `targets`. */
export interface BakeMacTarget {
  target: 'mac';
  /** Also build `<Product>_<version>_<arch>.dmg` during `bake package desktop`. */
  dmg?: boolean | BakeDmgInstaller;
  /** Minimum macOS version (e.g. `'14.0'`). Sets `LSMinimumSystemVersion` and `MACOSX_DEPLOYMENT_TARGET`. Default: `'14.0'`. */
  minimumSystemVersion?: string;
  /** Extra files or directories copied to `Contents/Resources/<dest>` before signing. */
  resources?: BakeResources;
}

/** Windows NSIS installer settings: either BakeNative's generated template (+ optional hooks) or a custom `.nsi` script. */
export type BakeNsisInstaller =
  | {
      /** `'perUser'` (default: `%LOCALAPPDATA%\<Name>`, no UAC) or `'perMachine'` (Program Files, admin). */
      installMode?: 'perUser' | 'perMachine';
      /** Relative `.nsh` file defining any of `NSIS_HOOK_PREINSTALL`, `NSIS_HOOK_POSTINSTALL`, `NSIS_HOOK_PREUNINSTALL`, `NSIS_HOOK_POSTUNINSTALL`. */
      hooks?: string;
      script?: never;
    }
  | {
      /** Full custom `.nsi` script relative to `bake.config.ts`. Receives `VERSION`, `STAGE_DIR`, `OUT_FILE`, `PRODUCTNAME`, `MAINBINARYNAME`, and optional `ICON_PATH`, `PUBLISHER`, `COPYRIGHT`. */
      script: string;
      installMode?: never;
      hooks?: never;
    };

/** Standard BakeNative native permission names. */
export type BakePermissionName =
  | 'camera'
  | 'photos'
  | 'microphone'
  | 'location'
  | 'locationAlways'
  | 'notifications'
  | 'biometrics'
  | 'contacts'
  | 'calendars'
  | 'bluetooth';

/** Configuration value for one permission in `bake.config.ts`. */
export type BakePermissionValue =
  | boolean
  | string
  | {
      /** Human-readable usage description (used for iOS Info.plist when `ios` is not set). */
      usage?: string;
      /** iOS Info.plist usage string, or `false` to omit the permission on iOS. */
      ios?: string | false;
      /** Android permission name(s), or `false` to omit the permission on Android. */
      android?: string | readonly string[] | false;
    };

/** Map of standard permission names to their configuration. */
export type BakePermissionsConfig = Readonly<Partial<Record<BakePermissionName, BakePermissionValue>>>;

/** Supported value types for iOS `Info.plist` entries in `bake.config.ts`. */
export type BakeIosInfoPlistValue = string | boolean | readonly string[];

/** Configured `ios` entry inside `targets`. */
export interface BakeIosTarget {
  target: 'ios';
  /** Minimum iOS version (e.g. `'16.0'`). Sets `MinimumOSVersion` / deployment target. Default: `'16.0'`. */
  minimumOSVersion?: string;
  /** iOS-specific permission overrides merged on top of top-level `permissions`. */
  permissions?: BakePermissionsConfig;
  /** Extra Info.plist keys merged into the generated iOS host Info.plist. */
  infoPlist?: Readonly<Record<string, BakeIosInfoPlistValue>>;
}

/** One `<uses-feature>` entry inside an Android target configuration. */
export interface BakeAndroidFeature {
  name: string;
  required?: boolean;
}

/** Configured `android` entry inside `targets`. */
export interface BakeAndroidTarget {
  target: 'android';
  /** Lowest Android API level (29–37). Same meaning as top-level `android.minSdk`. Default: `29`. */
  minSdk?: number;
  /** Android-specific permission overrides merged on top of top-level `permissions`. */
  permissions?: BakePermissionsConfig;
  /** Extra `<uses-permission android:name="..." />` entries merged into AndroidManifest.xml. */
  usesPermissions?: readonly string[];
  /** Extra `<uses-feature android:name="..." android:required="..." />` entries merged into AndroidManifest.xml. */
  usesFeatures?: readonly BakeAndroidFeature[];
}

/** Configured `windows` entry inside `targets`. */
export interface BakeWindowsTarget {
  target: 'windows';
  /** Also build `<Product>_<version>_x64-setup.exe` during `bake package desktop`. */
  nsis?: boolean | BakeNsisInstaller;
  /** Extra files or directories copied next to the staged executable (`<dest>`). */
  resources?: BakeResources;
}

/** A `targets` entry: a platform name, or a configured target with platform-specific settings. */
export type BakeTargetEntry = BakeTarget | BakeIosTarget | BakeAndroidTarget | BakeMacTarget | BakeWindowsTarget;

export const bundledFonts = ['geist', 'geist-italic', 'geist-mono', 'geist-mono-italic'] as const;

/** Configuration for one launch screen in `bake.config.ts`. */
export interface BakeScreenConfig {
  /** Relative path to the screen's first-screen component (e.g. `'./src/screens/Login.tsx'`). */
  entry?: string;
  /** Mark this screen as the default launch screen. At most one screen may set `default: true`. */
  default?: boolean;
  /** Whether to bake `frames/<name>.baked` for 1-frame launch (default `true`). Set `false` to boot Hermes directly. */
  bake?: boolean;
}

/**
 * Launch screens declared in `bake.config.ts`:
 * - A shorthand list (`['login', 'main']`), where the first screen is the default and `src/App.{tsx,tsrx}` branches on `screen()`.
 * - An object mapping screen names to `{ entry?, default? }` configs, where per-screen `entry` components are bundled into the single `app.hbc`.
 */
export type BakeScreensConfig = readonly string[] | Readonly<Record<string, BakeScreenConfig>>;

/**
 * The app's `bake.config.ts` (also .mts, .cts, .js, .mjs), at the app root:
 *
 *   import { defineConfig } from 'bake-native';
 *   export default defineConfig({ targets: ['web', 'ios', 'android'] });
 *
 * The bake CLI reads it (docs: reference/config). Unknown keys are errors.
 */
export interface BakeConfig {
  /** Select the app renderer package (e.g. 'react', 'octane', or a custom renderer) when multiple entries exist. */
  renderer?: string;
  /** Inline Vite options for all targets. Bake installs its own plugins and controls the entry and output. */
  vite?: BakeViteOptions;
  /** Octane compiler options for .tsrx components. */
  compiler?: {
    strong?: boolean;
    strongDependencies?: { require?: boolean; allow?: readonly string[] };
  };
  /**
   * The platforms the app ships on. Each entry is a platform name (`'web'`, `'ios'`, `'android'`,
   * `'mac'`, `'windows'`) or a configured target (`{ target: 'ios', ... }`,
   * `{ target: 'android', ... }`, `{ target: 'mac', dmg, resources }`,
   * `{ target: 'windows', nsis, resources }`). `bake build`, `bake dev`, `bake package` and
   * `bake check` use them when `--target` is not given, and refuse a `--target` outside them.
   * Default: `['web']`.
   */
  targets?: readonly BakeTargetEntry[];
  /** Fonts registered before the first frame. Local files are relative to the app root. */
  fonts?: readonly (
    | (typeof bundledFonts)[number]
    | { family: string; src: string; weight?: number | readonly [number, number]; style?: 'normal' | 'italic' }
  )[];
  /**
   * Settings for a standalone native host generated by create-bake-app.
   * Embedded bundles omit app and inherit their native host's shell.
   */
  app?: BakeAppConfig;
  /** The Android target's settings. */
  android?: BakeAndroidConfig;
  /**
   * Native permissions declared by the app (single source of truth for iOS Info.plist usage
   * descriptions, AndroidManifest.xml `<uses-permission>` / `<uses-feature>` entries, and bundle
   * compatibility checks). Per-target overrides can also be set on `{ target: 'ios', permissions }`
   * and `{ target: 'android', permissions }`.
   */
  permissions?: BakePermissionsConfig;
  /**
   * The languages the app ships, as BCP 47 tags (`['en', 'ko']`); the first is the default.
   * `bake build` bakes a first screen per locale (`frame.<tag>.baked`), each host opens the
   * one matching the user's preferred languages, and the bundle reads it with `locale()` from
   * `@bake-native/core`. Without it the app has one locale, `en`. Right-to-left locales are
   * refused until the layout supports them. An explicit list selects FormatJS data for
   * statically referenced Intl APIs. On Android, iOS, macOS and Windows the build fetches
   * and caches the SDK for used Hermes extensions. Web loads polyfills for missing APIs
   * when the module that uses them runs.
   */
  locales?: string[];
  /**
   * Launch screens baked as per-screen first-screen snapshots (`frames/<screen>.baked`) alongside
   * the single `app.hbc` and `manifest.json`. Accepts either a shorthand list (`['login', 'main']`,
   * first is default) or a map (`{ login: { entry: './src/screens/Login.tsx', default: true }, main: { entry: './src/screens/Main.tsx' } }`).
   */
  screens?: BakeScreensConfig;
  /**
   * Whether `bake build` bakes this app's first screen (default true). The first screen is
   * the root's first render, so the switch is the whole bundle: `false` for an app whose first
   * render must read runtime values (the host's props, the clock, native state). Such an app has
   * no baked first screen, and its first render gets the host's props. App-wide Strong mode
   * always requires a verified first screen for native builds and conflicts with false.
   */
  bake?: boolean;
  /**
   * When a baked native app evaluates `chunks/app-main-<hash>.hbc` behind its small `app.hbc` shell.
   * `true` (the default): right after the baked frame, so mount effects and animations start without
   * input. `'interaction'`: on the first input (Octane handles a first press with its per-screen
   * handler chunk). `false`: at once, with no shell.
   */
  resumable?: boolean | 'interaction';
  /**
   * Native module registries besides the official one, by alias: `bake add <alias>/<name>` copies
   * from them. A value is an https URL or a directory holding the registry's index.json
   * (docs: guides/bake-add). Setting `bakenative` replaces the official registry. A private registry
   * takes `{ url, headers }`; `${NAME}` in a header is read from the environment when bake sends
   * the request, so tokens stay out of the config and the lock:
   * `acme: { url: 'https://acme.dev/r', headers: { Authorization: 'Bearer ${ACME_TOKEN}' } }`.
   */
  registries?: Record<string, string | BakeRegistry>;
  /**
   * Direct updates: a signal bound to an element's inline `transform` or `opacity` moves the native
   * view without a batch or a commit wherever nothing else owns that property (docs: guides/direct
   * updates). On by default. `false` turns it off for the app; `{ exclude: ['src/legacy/**'] }`
   * for the files matching those globs (relative to the app root).
   */
  direct?: boolean | { exclude?: string[] };
  /**
   * CSS a build step generates (Tailwind's utilities, a component library's classes) that the app
   * keeps web-only where a native target cannot draw it. A native build fails on such CSS; each
   * entry here leaves that CSS out on the targets that reject it, and the build lists what it
   * left out. An entry is a property (`'background-clip'`), a declaration (`'appearance: button'`),
   * a pseudo-class or pseudo-element (`':has()'`, `'::placeholder'`, `'::-webkit-*'`) or an
   * at-rule (`'@container'`). For CSS you write, use `@supports not (-bake-native: true)`.
   */
  css?: { webOnly?: readonly string[] };
  /**
   * Third-party code the app adds itself (a library vendored into its native host, an icon set,
   * a font it ships outside `fonts`): `bake build` lists each entry in the THIRD_PARTY_NOTICES.txt
   * / .json it writes into the app's outputs, with the license text in `file` (relative to
   * bake.config.ts). Packages the bundle contains and the BakeNative runtime are listed without
   * an entry (docs: guides/packaging#third-party-notices).
   */
  notices?: readonly BakeNoticeEntry[];
  /**
   * Development tools configuration for `bake dev` (Chrome DevTools CDP server, auto-open behavior,
   * and Rozenite plugin host integration).
   */
  devtools?: boolean | BakeDevtoolsConfig;
}

/** Rozenite plugin host configuration inside `devtools.rozenite`. */
export interface BakeRozeniteConfig {
  /** Enable or disable Rozenite plugin discovery and hosting (default: `true`). */
  enabled?: boolean;
  /** Explicit allow-list of Rozenite plugin package names (disables auto-discovery when set). */
  include?: readonly string[];
  /** Package names excluded from Rozenite auto-discovery. */
  exclude?: readonly string[];
  /** Plugin ids whose UI panels are destroyed when detached instead of kept alive. */
  destroyOnDetachPlugins?: readonly string[];
  /** How Rozenite plugins are displayed in the DevTools shell (`'sidebar'` or `'tabs'`). */
  pluginDisplay?: 'sidebar' | 'tabs';
}

/** DevTools configuration (`devtools` in `bake.config.ts`). */
export interface BakeDevtoolsConfig {
  /** Enable the Chrome DevTools (CDP) & Rozenite server in `bake dev` (default: `true`). */
  enabled?: boolean;
  /** Automatically open Chrome DevTools on interactive `bake dev` startup (default: `true`). */
  open?: boolean;
  /** Preferred loopback port for the CDP & Rozenite DevTools server (default: `8097`, `0` for any free port). */
  port?: number;
  /** Rozenite plugin integration (`true`, `false`, or detailed options; default: `true`). */
  rozenite?: boolean | BakeRozeniteConfig;
}

/** One `notices` entry of bake.config.ts. */
export interface BakeNoticeEntry {
  name: string;
  version?: string;
  /** An SPDX expression, such as `MIT` or `Apache-2.0`. */
  license: string;
  url?: string;
  /** The license text, relative to bake.config.ts. */
  file: string;
}

/** A registry in bake.config.ts `registries` that needs request headers. */
export interface BakeRegistry {
  url: string;
  headers?: Record<string, string>;
}

interface BakeMobileBranding {
  /** Native application identifier. Use a platform override to preserve an existing store listing. */
  appId?: string;
  /** PNG relative to the app root. iOS requires 1024 × 1024. */
  icon?: string;
  splash?: {
    /** Centered PNG relative to the app root. */
    image?: string;
    /** Opaque #RRGGBB. */
    backgroundColor?: string;
  };
}

interface BakeAppConfig extends BakeMobileBranding {
  mac?: { appId?: string; icon?: string };
  windows?: { appId?: string; icon?: string };
  desktop?: BakeDesktopShell;

  name?: string;
  /** Publisher / company name written to Windows Add/Remove Programs and installer version metadata. */
  publisher?: string;
  /** Copyright string written to macOS `NSHumanReadableCopyright` and Windows `LegalCopyright`. */
  copyright?: string;
  ios?: BakeMobileBranding;
  android?: BakeMobileBranding & {
    /** Foreground PNG and opaque #RRGGBB background for Android's masked launcher icon. */
    adaptiveIcon?: { foregroundImage: string; backgroundColor: string };
  };
}

/** Window and tray settings shared by the standalone macOS and Windows hosts. */
interface BakeDesktopShell {
  window?: {
    startVisible?: boolean;
    titleBar?: 'system' | 'hidden';
    showInTaskbar?: boolean;
    alwaysOnTop?: boolean;
  };
  tray?: {
    click?: 'menu' | 'toggle';
    menu?: (
      | { label: string; action: 'show' | 'hide' | 'toggle' | 'quit' }
      | { label: string; action: 'app'; id: string }
    )[];
  };
}

/** `android` in bake.config.ts. */
export interface BakeAndroidConfig {
  /**
   * The lowest Android API level the app runs on: 29 (the BakeNative host's own minimum) through 37.
   * `bake build --target android` writes it into the generated `.bake/native/android` module, whose
   * `min-sdk` file the app's Gradle build reads for `minSdk`, and the CSS check follows it:
   * `filter: blur()` / `drop-shadow()` (RenderEffect, API 31) are a build error below 31.
   * Default: 29.
   */
  minSdk?: number;
}

/** Types the config; returns it unchanged. */
export function defineConfig(config: BakeConfig): BakeConfig {
  return config;
}
