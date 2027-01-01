import type { BakeViteOptions } from '@bake-native/bundler-vite';
import type { BakePluginOption } from './plugin.ts';
import type { BakeViewportFit } from './viewport-fit.ts';
import type {
  BakeAndroidFeature,
  BakeIosInfoPlistValue,
  BakePermissionName,
  BakePermissionsConfig,
  BakePermissionValue,
  BakeTarget,
} from '@bake-native/codegen';

export type {
  BakeDevToolsApi,
  BakeDevToolsMiddleware,
  BakeHookResult,
  BakePlugin,
  BakePluginApply,
  BakePluginContext,
  BakePluginLogger,
  BakePluginOption,
  BakePluginOrder,
} from './plugin.ts';

export type {
  BakeAndroidFeature,
  BakeIosInfoPlistValue,
  BakePermissionName,
  BakePermissionsConfig,
  BakePermissionValue,
  BakeTarget,
};

/** Maps a JSON field from a Frame-0 token refresh response into a prefetch header (and optional storage key). */
export interface BakePrefetchTokenRefreshMapping {
  /** Target HTTP header name to update on the prefetched request (e.g. `'Authorization'`). */
  header: string;
  /** Dot-separated JSON path in the refresh response body (e.g. `'access_token'` or `'data.token'`). */
  jsonPath: string;
  /** Optional header value template where `{{value}}` is substituted with the extracted token (default `'{{value}}'`). */
  valueTemplate?: string;
  /** Optional storage key to persist the refreshed token (`'kv:<store>/<key>'` or `'secure:<key>'`). */
  storageKey?: string;
}

/** Declarative cold-start token refresh config for Frame-0 prefetches (executes natively before Hermes boots). */
export interface BakePrefetchTokenRefreshConfig {
  /** Static `https://` (or loopback `http://`) refresh endpoint URL. */
  url: string;
  /** HTTP method (`'POST'` by default, or `'GET'`). */
  method?: 'GET' | 'POST';
  /** Optional request headers (supports `${storage:...}` and `${prop:...}` slots). */
  headers?: Record<string, string>;
  /** Optional UTF-8 request body for POST requests (supports `${json:storage:...}` and `${storage:...}` slots). */
  body?: string;
  /** Optional required slot gates (e.g. `['storage:secure:refreshToken']`). */
  require?: readonly string[];
  /** `'on401'` (default, zero extra RTT when token is warm) or `'always'` (pre-flight before Frame-0 fetch). */
  when?: 'on401' | 'always';
  /** Behavior when refresh fails in `'always'` mode: `'useStoredHeaders'` (default) or `'skip'`. */
  onFailure?: 'useStoredHeaders' | 'skip';
  /** Extracts refreshed values from the JSON response into prefetch request headers. */
  mappings: readonly BakePrefetchTokenRefreshMapping[];
}

/** Object form of `prefetch` in `bake.config.ts`. */
export interface BakePrefetchConfig {
  /** Enable or disable automatic Frame-0 `fetch()` prefetching (`true` by default). */
  enabled?: boolean;
  /** Optional native cold-start token refresh executed before Hermes boots on 401 or pre-flight. */
  tokenRefresh?: BakePrefetchTokenRefreshConfig;
}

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

/** macOS Developer ID code signing settings (`targets: [{ target: 'mac', signing }]`). */
export interface BakeMacSigningConfig {
  /** Signing identity name or hash (e.g. `'Developer ID Application: Acme Inc (TEAMID)'`). Can also be set via `BAKE_MAC_SIGN_IDENTITY` / `APPLE_SIGNING_IDENTITY`. */
  identity?: string;
  /** Relative path to a custom `.plist` entitlements file. When omitted during non-ad-hoc signing, BakeNative writes a default Hardened Runtime entitlements plist. */
  entitlements?: string;
  /** Enable Hardened Runtime (`codesign --options runtime`). Defaults to `true` for Developer ID signing. */
  hardenedRuntime?: boolean;
  /** Include an Apple secure timestamp (`codesign --timestamp`). Defaults to `true` for Developer ID signing. */
  timestamp?: boolean;
}

/** macOS notarization settings (`xcrun notarytool` + `xcrun stapler`). Secrets are read from keychain or environment variables. */
export interface BakeMacNotarizeConfig {
  /** Keychain profile stored via `xcrun notarytool store-credentials` (or `BAKE_NOTARY_PROFILE`). */
  keychainProfile?: string;
  /** Apple ID email (paired with `teamId` and app-specific password in `passwordEnv`). */
  appleId?: string;
  /** 10-character Apple Developer Team ID (or `BAKE_APPLE_TEAM_ID`). */
  teamId?: string;
  /** Environment variable holding the Apple app-specific password (default: `'BAKE_APPLE_PASSWORD'`). */
  passwordEnv?: string;
  /** Relative path to an App Store Connect API `.p8` key file (or `BAKE_APPLE_API_KEY`). */
  apiKey?: string;
  /** App Store Connect API Key ID (or `BAKE_APPLE_API_KEY_ID`). */
  apiKeyId?: string;
  /** App Store Connect API Issuer UUID (or `BAKE_APPLE_API_ISSUER`). */
  apiIssuer?: string;
}

/** Desktop update feed settings for OTA bundle updates and native installer releases. */
export interface BakeDesktopUpdatesConfig {
  /** HTTPS base URL where release artifacts and update manifests are hosted (e.g. `'https://releases.example.com/my-app'`). */
  url: string;
  /** Release channel name (default: `'stable'`). */
  channel?: string;
  /** Optional public key or key fingerprint stored in the update manifest for client signature verification. */
  pubKey?: string;
  /** Output filename for the emitted update manifest inside `dist/standalone/` (default: `'latest-mac.json'` or `'latest-windows.json'`). */
  manifest?: string;
}

/** Configured `mac` entry inside `targets`. */
export interface BakeMacTarget {
  target: 'mac';
  /** Also build `<Product>_<version>_<arch>.dmg` during `bake package desktop`. */
  dmg?: boolean | BakeDmgInstaller;
  /** Explain why this macOS app needs microphone input. Enables audio input with default hardened signing. */
  microphoneUsageDescription?: string | false;
  /** Minimum macOS version (e.g. `'14.0'`). Sets `LSMinimumSystemVersion` and `MACOSX_DEPLOYMENT_TARGET`. Default: `'14.0'`. */
  minimumSystemVersion?: string;
  /** Extra files or directories copied to `Contents/Resources/<dest>` before signing. */
  resources?: BakeResources;
  /** Developer ID code signing settings (`codesign`). Omit for local ad-hoc signing. */
  signing?: BakeMacSigningConfig;
  /** Submit the signed `.dmg` (or `.app` zip) to Apple notarization (`xcrun notarytool`) and staple the ticket (`xcrun stapler`). */
  notarize?: boolean | BakeMacNotarizeConfig;
  /** Emit a desktop update feed manifest (`latest-mac.json`) alongside the packaged output and embed update metadata in `Shell.json`. */
  updates?: BakeDesktopUpdatesConfig;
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

/** Configured `android` entry inside `targets`. */
export interface BakeAndroidTarget {
  target: 'android';
  /** Lowest Android API level (28–37). Same meaning as top-level `android.minSdk`. Default: `28`. */
  minSdk?: number;
  /** Android-specific permission overrides merged on top of top-level `permissions`. */
  permissions?: BakePermissionsConfig;
  /** Extra `<uses-permission android:name="..." />` entries merged into AndroidManifest.xml. */
  usesPermissions?: readonly string[];
  /** Extra `<uses-feature android:name="..." android:required="..." />` entries merged into AndroidManifest.xml. */
  usesFeatures?: readonly BakeAndroidFeature[];
}

/** Windows Authenticode code signing settings (`signtool` or custom cloud-HSM signing command). */
export interface BakeWindowsSigningConfig {
  /** Relative path to a `.pfx` / `.p12` certificate file (or `BAKE_WINDOWS_CERT_FILE`). */
  certificateFile?: string;
  /** Environment variable holding the PFX password (default: `'BAKE_WINDOWS_CERT_PASSWORD'`). */
  certificatePasswordEnv?: string;
  /** SHA-1 thumbprint of a certificate in the Windows certificate store (or `BAKE_WINDOWS_CERT_SHA1`). */
  certificateSha1?: string;
  /** Certificate subject name in the Windows certificate store (or `BAKE_WINDOWS_CERT_SUBJECT`). */
  certificateSubjectName?: string;
  /** Digest algorithm passed to `signtool /fd` and `/td` (default: `'sha256'`). */
  digestAlgorithm?: 'sha256' | 'sha384' | 'sha512';
  /** RFC 3161 timestamp server URL passed to `signtool /tr` (default: `'http://timestamp.digicert.com'`). Set to `false` to omit timestamping. */
  timestampUrl?: string | false;
  /** Signing description (`/d`). */
  description?: string;
  /** Signing description URL (`/du`). */
  descriptionUrl?: string;
  /** Custom signing command template for cloud HSMs / Azure Trusted Signing / SignPath. Must include `'{file}'`, e.g. `['azuresigntool', 'sign', '...', '{file}']`. */
  signCommand?: readonly string[];
}

/** Windows MSIX package settings (`makeappx pack` + generated `AppxManifest.xml`). */
export interface BakeMsixInstaller {
  /** MSIX `Identity/@Name` (3-50 ASCII letters, digits, dots, hyphens). Defaults to `app.windows.appId` or `app.appId`. */
  identityName?: string;
  /** Required X.500 publisher distinguished matching the signing certificate subject (e.g. `'CN=Example Studio'`). */
  publisher: string;
  /** Human-readable publisher name shown in Windows. Defaults to `app.publisher` or `app.name`. */
  publisherDisplayName?: string;
  /** Relative `.png` logo path bundled as `Assets/StoreLogo.png` in the MSIX package. */
  logo?: string;
  /** Minimum Windows 10/11 build version (default: `'10.0.19041.0'`). */
  minVersion?: string;
  /** Max tested Windows build version (default: `'10.0.26100.0'`). */
  maxVersionTested?: string;
}

/** Configured `windows` entry inside `targets`. */
export interface BakeWindowsTarget {
  target: 'windows';
  /** Also build `<Product>_<version>_x64-setup.exe` during `bake package desktop`. */
  nsis?: boolean | BakeNsisInstaller;
  /** Also build `<Product>_<version>_x64.msix` during `bake package desktop` (requires `makeappx` from the Windows SDK). */
  msix?: BakeMsixInstaller;
  /** Extra files or directories copied next to the staged executable (`<dest>`). */
  resources?: BakeResources;
  /** Authenticode code signing settings applied to the staged `.exe`, NSIS installer, and MSIX package. */
  signing?: BakeWindowsSigningConfig;
  /** Emit a desktop update feed manifest (`latest-windows.json`) alongside the packaged output and embed update metadata in `Shell.json`. */
  updates?: BakeDesktopUpdatesConfig;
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
  /**
   * Alias Tier 1 named imports from `react-native` to `@bake-native/react` (default false).
   * Unsupported symbols, namespace/default imports, internal paths and unsupported native
   * libraries fail the build. Plain config objects and `defineConfig` accept the same flag.
   */
  reactNativeCompat?: boolean;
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
  /**
   * Whether the app draws behind the status bar, the camera cutout and the home indicator: the
   * `viewport-fit` of a web page. With `'cover'` the page starts at the top edge of the screen and
   * keeps its content clear with `env(safe-area-inset-*)`. It is for the app's own page on web, iOS
   * and Android. A bundle inside another app, and a host that sets `ignoresSafeArea` itself, do not
   * change. Default: `'auto'`, a page that starts below the status bar.
   */
  viewportFit?: BakeViewportFit;
  /** The Android target's settings. */
  android?: BakeAndroidConfig;
  /**
   * Native permissions declared by the app (single source of truth for iOS Info.plist usage
   * descriptions, AndroidManifest.xml `<uses-permission>` / `<uses-feature>` entries, and bundle
   * compatibility checks). Per-target overrides can also be set on `{ target: 'ios', permissions }`
   * and `{ target: 'android', permissions }`. A standalone macOS app also uses the shared
   * microphone description (string or `usage`) for Info.plist and default hardened signing.
   * Set `microphoneUsageDescription` on the mac target to override it or `false` to opt out.
   */
  permissions?: BakePermissionsConfig;
  /**
   * The languages the app ships, as BCP 47 tags (`['en', 'ko']`); the first is the default.
   * `bake build` bakes first screens in the first tag only. The bundle reads the current tag with
   * `locale()` from `@bake-native/core`: the language the embedding app gives, else the one saved
   * with `setLocale`, else the first of the user's languages that is in this list, else the first
   * tag. The writing direction follows it, never the device.
   * Without it the app has one locale, `en`. Right-to-left locales are
   * supported on every target (web, iOS, macOS, Android, and Windows).
   */
  locales?: string[];
  /**
   * `Intl` APIs that the app's native binary gets besides the four that every app has (`Collator`, `DateTimeFormat`,
   * `NumberFormat`, `getCanonicalLocales`), with the data of all `locales`: `['PluralRules', 'ListFormat']`.
   * The list is explicit because an over-the-air update cannot bring a native part: a binary holds what is named
   * here, also when no code calls it yet. A native build stops at a use of an API that is not named.
   * The web is not affected: it has the browser's `Intl`.
   */
  intl?: (
    | 'supportedValuesOf'
    | 'Locale'
    | 'PluralRules'
    | 'ListFormat'
    | 'DisplayNames'
    | 'Segmenter'
    | 'RelativeTimeFormat'
    | 'DurationFormat'
  )[];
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
   * `true`: a build passes when a baked first screen shows nothing (default false: the error
   * `first-screen-empty`). The screen is baked as before, and nothing else changes in the app.
   */
  allowEmptyFirstScreen?: boolean;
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
   * Automatic Frame-0 `fetch()` prefetching for baked screens (`true` by default).
   * When enabled, `bake build` captures first-frame `fetch()` calls into `manifest.json` so native
   * hosts fire them before Hermes boots, and fails closed if a first-frame `fetch()` cannot be baked.
   * Pass `false` to opt out, or an object `{ enabled?, tokenRefresh? }` to configure native cold-start
   * token refresh before Hermes boots.
   */
  prefetch?: boolean | BakePrefetchConfig;
  /**
   * Production crash symbolication source maps (`bake build`).
   * `'hidden'` or `true` (default): compiles Hermes bytecode with `-output-source-map`, composes
   * TS/TSX/TSRX -> JS -> `.hbc` source maps with deterministic Debug IDs, and writes them to
   * `dist/symbols/<target>/` (isolated from the shipped bundle directory). The web target writes
   * hidden `.js.map` files (no `sourceMappingURL` comment) next to its chunks in `dist/web/assets/`.
   * `false`: skips production symbol generation and keeps inline Hermes debug info; web writes no maps.
   */
  sourcemap?: boolean | 'hidden';
  /**
   * Development tools configuration for `bake dev` (Chrome DevTools CDP server & auto-open behavior).
   */
  devtools?: boolean | BakeDevtoolsConfig;
  /**
   * Optional bundler-agnostic plugins (`BakePlugin`) extending config, module transforms,
   * and `bake dev` DevTools.
   */
  plugins?: readonly BakePluginOption[];
}

/** DevTools configuration (`devtools` in `bake.config.ts`). */
export interface BakeDevtoolsConfig {
  /** Enable the Chrome DevTools (CDP) server in `bake dev` and `bake run` (default: `true`). */
  enabled?: boolean;
  /** Automatically open Chrome DevTools on interactive `bake dev` and `bake run` startup (default: `true`). */
  open?: boolean;
  /** Preferred loopback port for the CDP DevTools server (default: `8097`, `0` for any free port). */
  port?: number;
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
    /** Shown while the system is in dark mode. A field left out has its light value. */
    dark?: { image?: string; backgroundColor?: string };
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
    /** Overlay draws app content behind the desktop window controls. Defaults to system. */
    titleBar?: 'system' | 'hidden' | 'overlay';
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
   * `min-sdk` file the app's Gradle build reads for `minSdk`.
   * Default: 29.
   */
  minSdk?: number;
}

/** Forward the compatibility option through the Vite settings shared by all build targets. */
export function defineConfig(config: BakeConfig): BakeConfig {
  if (!Object.hasOwn(config, 'reactNativeCompat')) return config;
  const { reactNativeCompat, vite, ...rest } = config;
  if (reactNativeCompat !== undefined && typeof reactNativeCompat !== 'boolean')
    throw new TypeError('reactNativeCompat must be a boolean');
  if (vite !== undefined && (!vite || typeof vite !== 'object' || Array.isArray(vite)))
    throw new TypeError('vite must be an object');
  return { ...rest, vite: { ...vite, reactNativeCompat } };
}
