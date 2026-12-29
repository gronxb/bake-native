import type {
  BakeConfig,
  BakeIosInfoPlistValue,
  BakePrefetchTokenRefreshConfig,
  BakeRegistry,
  BakeTarget,
} from '../../src/config.ts';
import type { ResumableWake } from '../../src/native-chunks.ts';
import type { NoticeComponent } from '../../src/notices.ts';
import type { BakePlugin } from '../../src/plugin.ts';
import type {
  ResolvedMacNotarize,
  ResolvedMacSigning,
  ResolvedMsixInstaller,
  ResolvedWindowsSigning,
} from '../../src/desktop-signing.ts';
import type { ResolvedDesktopUpdates } from '../../src/desktop-updates.ts';
import type { ResolvedAndroidFeature, ResolvedPermissions } from '@bake-native/codegen';
import type { configFonts } from '../fonts.js';
import type { standaloneApp } from '../standalone-app.js';

export const TARGETS = ['web', 'ios', 'android', 'mac', 'windows'] as const satisfies readonly BakeTarget[];
export const CONFIG_EXTENSIONS = ['ts', 'mts', 'cts', 'js', 'mjs'] as const;
export const CONFIG_NAMES = ['bake.config', 'octane.config', 'oct.config']; // bake-legacy-name
export const CONFIG_FILES = CONFIG_NAMES.flatMap((name) => CONFIG_EXTENSIONS.map((ext) => `${name}.${ext}`));

/** What `targets` is when the config does not set it. */
export const DEFAULT_CONFIG_TARGETS: BakeTarget[] = ['web'];

/** `android.minSdk`: the BakeNative host's own minimum (the default) up to the compileSdk. */
export { ANDROID_MIN_SDK } from '@bake-native/codegen';
export const ANDROID_MAX_SDK = 37;

/** Default minimum iOS deployment target. */
export const IOS_MIN_OS_VERSION = '16.0';

/** Windows reserved device filenames that cannot be used as product or resource names. */
export const WIN_RESERVED_NAMES = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

export type CompilerOptions = Pick<NonNullable<BakeConfig['compiler']>, 'strong' | 'strongDependencies'>;

export type FailFn = (where: string, what: string) => never;

export class ConfigError extends Error {}

export interface ResolvedResource {
  /** Normalized POSIX destination path inside the app bundle or Windows stage directory. */
  dest: string;
  /** Absolute source file or directory path on disk. */
  src: string;
  isDir: boolean;
}

export interface ResolvedDmgInstaller {
  volumeName?: string;
  background?: string;
  window?: { x: number; y: number; width: number; height: number };
  iconSize?: number;
  textSize?: number;
  appPosition?: [number, number];
  applicationsPosition?: [number, number];
  /** True when custom background/window/icon layout options are configured. */
  styled: boolean;
}

export interface ResolvedMacPackage {
  dmg?: ResolvedDmgInstaller;
  /** Explain why this macOS app needs microphone input. Enables audio input with default hardened signing. */
  microphoneUsageDescription?: string | false;
  minimumSystemVersion: string;
  minimumSystemVersionExplicit: boolean;
  resources: ResolvedResource[];
  signing?: ResolvedMacSigning;
  notarize?: ResolvedMacNotarize;
  updates?: ResolvedDesktopUpdates;
}

export type ResolvedNsisInstaller =
  | {
      mode: 'generated';
      installMode: 'perUser' | 'perMachine';
      hooks?: string;
    }
  | {
      mode: 'script';
      script: string;
    };

export interface ResolvedWindowsPackage {
  nsis?: ResolvedNsisInstaller;
  msix?: ResolvedMsixInstaller;
  resources: ResolvedResource[];
  signing?: ResolvedWindowsSigning;
  updates?: ResolvedDesktopUpdates;
}

export interface DesktopTargetPackages {
  mac?: ResolvedMacPackage;
  windows?: ResolvedWindowsPackage;
}

export interface ResolvedIosTarget {
  minimumOSVersion: string;
  minimumOSVersionExplicit: boolean;
  /** Target-level `infoPlist` overrides declared on `{ target: 'ios', infoPlist }` (see `permissions.iosInfoPlist` for the full merged dict). */
  infoPlist: Record<string, BakeIosInfoPlistValue>;
}

export interface ResolvedAndroidTarget {
  minSdk: number;
  minSdkExplicit: boolean;
  /** Target-level `usesPermissions` declared on `{ target: 'android', usesPermissions }` (see `permissions.androidUsesPermissions` for the full merged list). */
  usesPermissions: string[];
  /** Target-level `usesFeatures` declared on `{ target: 'android', usesFeatures }` (see `permissions.androidUsesFeatures` for the full merged list). */
  usesFeatures: ResolvedAndroidFeature[];
}

export interface ResolvedScreen {
  name: string;
  /** Relative POSIX path from the app root (e.g. `src/screens/Login.tsx`), when declared with `entry`. */
  entry?: string;
  /** Absolute path on disk, when declared with `entry`. */
  entryAbs?: string;
  default: boolean;
  /** False when opted out of frame-0 baking (`bake: false`). Defaults to `true`. */
  bake?: boolean;
}

export interface ResolvedScreens {
  /** Declared screen names in declaration order. */
  names: string[];
  /** Default launch screen (the one marked `default: true`, or the first declared screen). */
  defaultScreen: string;
  /** Normalized screen definitions in declaration order. */
  entries: ResolvedScreen[];
  /** True when every declared screen provides an explicit `entry` component. */
  allHaveEntries: boolean;
}

export interface ResolvedDevtoolsConfig {
  enabled: boolean;
  open: boolean;
  port?: number;
}

export interface ResolvedPrefetchConfig {
  enabled: boolean;
  tokenRefresh?: BakePrefetchTokenRefreshConfig;
}

export interface LoadedConfig {
  /** Absolute path of the file. */
  file: string;
  /** Its file name (bake.config.ts), for messages. */
  name: string;
  /** The declared targets (DEFAULT_CONFIG_TARGETS when `targets` is not set). */
  targets: BakeTarget[];
  /** Per-target desktop packaging/installer settings declared inside `targets`. */
  desktopPackages: DesktopTargetPackages;
  /** Resolved iOS target settings (present when `ios` is in `targets`). */
  iosTarget?: ResolvedIosTarget;
  /** Resolved Android target settings (present when `android` is in `targets`). */
  androidTarget?: ResolvedAndroidTarget;
  /** Resolved native permissions, Info.plist entries, and Android manifest declarations. */
  permissions: ResolvedPermissions;
  /** `android.minSdk` / `{ target: 'android', minSdk }` (ANDROID_MIN_SDK when not set). */
  androidMinSdk: number;
  /** `locales` ([] when not set: one locale, `en`, and one first screen). */
  locales: string[];
  /** `intl` ([] when not set). */
  intl: string[];
  /** `screens` (undefined when not set: single-screen `frame.baked` behavior). */
  screens?: ResolvedScreens;
  /** `bake` (true when not set): whether `bake build --bake` bakes this app's first screen. */
  bake: boolean;
  /** `prefetch` (true when not set): automatic Frame-0 fetch() prefetch baking. */
  prefetch: boolean;
  /** Optional declarative cold-start token refresh config emitted to `manifest.json`. */
  prefetchTokenRefresh?: BakePrefetchTokenRefreshConfig;
  /** `resumable` (enabled by default for baked native builds). */
  resumable: { enabled: boolean; wake: ResumableWake };
  /** `registries` ({} when not set). */
  registries: Record<string, string | BakeRegistry>;
  /** `direct`: on (default) and the excluded globs. */
  direct: { on: boolean; exclude: string[] };
  /** `css.webOnly` ([] when not set). */
  css: { webOnly: string[] };
  fontSettings: ReturnType<typeof configFonts>;
  /** `notices`: the app's own third-party entries, with their license texts ([] when not set). */
  notices: NoticeComponent[];
  /** `sourcemap`: emit composed production crash source maps into `dist/symbols/<target>/` (default `true`). */
  sourcemap: boolean;
  /** `devtools`: DevTools CDP settings for `bake dev`. */
  devtools?: ResolvedDevtoolsConfig;
  /** `plugins`: Flattened and ordered `BakePlugin` instances from `bake.config.ts`. */
  plugins: readonly BakePlugin[];
  config: BakeConfig;
  app?: ReturnType<typeof standaloneApp>;
  compiler?: CompilerOptions;
}
