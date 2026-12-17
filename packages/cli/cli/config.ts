// bake.config.{ts,mts,cts,js,mjs}: the app's configuration file, found and read with unconfig at
// the app root (--root) only, never in a parent directory: an app without one behaves exactly as
// before the file existed. CLI only: the library entry (src/config.ts) has defineConfig and the
// types, never this loader.
//
// TypeScript is loaded by Node itself (type stripping: erasable syntax only, types come in with
// `import type`); no TS loader ships with bake. On a Node without type stripping on by default
// (22.14 to 22.17, or --no-experimental-strip-types) the file is stripped with
// module.stripTypeScriptTypes into a temporary sibling file that is imported and deleted.
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isRtl } from '@bake-native/core/host';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { or } from '@optique/core/constructs';
import { type Message, message } from '@optique/core/message';
import { map, optional } from '@optique/core/modifiers';
import { flag } from '@optique/core/primitives';
import type { ValueParser } from '@optique/core/valueparser';
import { loadConfig } from 'unconfig';
import { validateViteConfig } from '../src/vite-config.ts';
import type { ResumableWake } from '../src/native-chunks.ts';
import { configFonts } from './fonts.js';
import { appEntries, type NoticeComponent } from '../src/notices.ts';
import { standaloneApp } from './standalone-app.js';
import { webIconPath } from '../src/web-favicon.ts';
import { COMPAT } from '../src/compat.js';
import { type BakePlugin, type BakePluginLogger, type BakePluginOption, resolvePlugins } from '../src/plugin.ts';
import type {
  BakeAndroidTarget,
  BakeConfig,
  BakeIosInfoPlistValue,
  BakeIosTarget,
  BakePermissionsConfig,
  BakeRegistry,
  BakeTarget,
} from '../src/config.js';
import {
  DEFAULT_WINDOWS_TIMESTAMP_URL,
  isValidMsixIdentityName,
  isValidMsixPublisher,
  type ResolvedMacNotarize,
  type ResolvedMacSigning,
  type ResolvedMsixInstaller,
  type ResolvedWindowsSigning,
  type WindowsDigestAlgorithm,
} from '../src/desktop-signing.ts';
import type { ResolvedDesktopUpdates } from '../src/desktop-updates.ts';
import {
  BAKE_PERMISSION_NAMES,
  isBakePermissionName,
  resolvePermissions,
  type ResolvedAndroidFeature,
  type ResolvedPermissions,
} from '@bake-native/codegen';

export const TARGETS = ['web', 'ios', 'android', 'mac', 'windows'] as const satisfies readonly BakeTarget[];
export const CONFIG_EXTENSIONS = ['ts', 'mts', 'cts', 'js', 'mjs'] as const;
const CONFIG_NAMES = ['bake.config', 'octane.config', 'oct.config']; // bake-legacy-name
export const CONFIG_FILES = CONFIG_NAMES.flatMap((name) => CONFIG_EXTENSIONS.map((ext) => `${name}.${ext}`));

/** `--target web,ios`: a list of targets, each once. */
export const targetList: ValueParser<'sync', BakeTarget[]> = {
  mode: 'sync',
  metavar: 'TARGETS',
  placeholder: ['web'],
  parse(input) {
    const targets: BakeTarget[] = [];
    // PowerShell passes `--target web,windows` to a .ps1 shim (pnpm.ps1, npm's bake.ps1) as an array,
    // which the shim joins with spaces: "web windows". Commas and spaces both separate targets.
    for (const token of input.split(/[\s,]+/).filter(Boolean)) {
      const target = TARGETS.find((platform) => platform === token.trim());
      if (!target)
        return { success: false, error: message`Unknown target ${token}. Choose from ${TARGETS.join(', ')}.` };
      if (!targets.includes(target)) targets.push(target);
    }
    if (!targets.length)
      return { success: false, error: message`Specify at least one target from ${TARGETS.join(', ')}.` };
    return { success: true, value: targets };
  },
  format: (targets) => targets.join(','),
};

/** --strict-aot / --no-strict-aot: true / false; undefined when neither is given (then
 *  "bakenative": { "strictAot" } in package.json decides, and strict is the default). */
export function strictAotFlag(on: Message) {
  return optional(
    or(
      map(flag('--strict-aot', { description: on }), () => true as const),
      map(
        flag('--no-strict-aot', {
          description: message`Turn strict AOT off: findings are warnings (also "bakenative": { "strictAot": false } in package.json).`,
        }),
        () => false as const,
      ),
    ),
  );
}

/** `--viewport WIDTHxHEIGHT`: positive finite dimensions (e.g. 800x600). */
export const viewportParser: ValueParser<'sync', string> = {
  mode: 'sync',
  metavar: 'WIDTHxHEIGHT',
  placeholder: '800x600',
  parse(input) {
    const match = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(input);
    if (!match)
      return { success: false, error: message`Expected WIDTHxHEIGHT with positive numbers, such as 800x600.` };
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0)
      return { success: false, error: message`Expected WIDTHxHEIGHT with positive numbers, such as 800x600.` };
    return { success: true, value: input };
  },
  format: (value) => value,
};

function isExistingFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Resolve a `--style` value: relative to `--root` first, else cwd for non-relative paths, else package specifier. */
export function resolveStyleArg(root: string, style: string): string {
  if (!style.trim()) throw new Error('--style: stylesheet path cannot be empty.');
  const inRoot = resolve(root, style);
  if (isExistingFile(inRoot)) return inRoot;
  const looksLikePath =
    style === '.' ||
    style === '..' ||
    style.startsWith('./') ||
    style.startsWith('../') ||
    style.startsWith('.\\') ||
    style.startsWith('..\\') ||
    isAbsolute(style);
  if (looksLikePath) {
    if (isExistingFile(style)) return resolve(style);
    if (existsSync(inRoot) || existsSync(style)) {
      throw new Error(`--style: expected a CSS file, not a directory: ${style}`);
    }
    throw new Error(`--style: stylesheet not found: ${style}`);
  }
  return isExistingFile(style) ? resolve(style) : style;
}

/** Shared `bake.config.ts` fields forwarded into `buildTargets` / `buildNative` / `preflight`. */
export function configBuildFields(config: LoadedConfig | null) {
  return {
    androidMinSdk: config?.androidMinSdk ?? ANDROID_MIN_SDK,
    iosMinimumOSVersion: config?.iosTarget?.minimumOSVersion,
    permissions: config?.permissions,
    renderer: config?.config.renderer,
    vite: config?.config.vite,
    fontSettings: config?.fontSettings,
    compiler: config?.compiler,
    direct: config?.direct ?? { on: true, exclude: [] },
    css: config?.css ?? { webOnly: [] },
    notices: config?.notices ?? [],
    locales: config?.locales ?? [],
    screens: config?.screens,
    unbaked: config ? !config.bake : false,
    prefetch: config?.prefetch ?? true,
    ...(config?.prefetchTokenRefresh ? { prefetchTokenRefresh: config.prefetchTokenRefresh } : {}),
    resumable: config?.resumable.enabled ?? true,
    resumableWake: config?.resumable.wake ?? 'frame',
    sourcemap: config?.sourcemap ?? true,
    devtools: config?.devtools,
    plugins: config?.plugins ?? [],
    webIcon: webIconPath(config),
  };
}

/** What `targets` is when the config does not set it. */
export const DEFAULT_CONFIG_TARGETS: BakeTarget[] = ['web'];

/** `android.minSdk`: the BakeNative host's own minimum (the default) up to the compileSdk. */
export const ANDROID_MIN_SDK = 29;
export const ANDROID_MAX_SDK = 37;
/** Default minimum iOS deployment target. */
export const IOS_MIN_OS_VERSION = '16.0';

/** The keys bake.config.ts has, for messages. */
const KEYS =
  'renderer, vite, targets, app, android, permissions, registries, direct, locales, screens, bake, prefetch, resumable, compiler, fonts, css, notices, sourcemap, devtools, plugins';
const OCTANE_APP_KEYS = {
  adapter: true,
  build: true,
  data: true,
  middlewares: true,
  platform: true,
  rootBoundary: true,
  router: true,
  server: true,
};

type CompilerOptions = Pick<NonNullable<BakeConfig['compiler']>, 'strong' | 'strongDependencies'>;

/** Keys of package.json "bakenative" that are not read from bake.config.ts yet (docs/design/bake-config.md). */
const PACKAGE_JSON_KEYS: Record<string, string> = {
  strictAot: '"bakenative": { "strictAot" }',
  package: '"bakenative": { "package": { ... } }',
};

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
  /** `screens` (undefined when not set: single-screen `frame.baked` behavior). */
  screens?: ResolvedScreens;
  /** `bake` (true when not set): whether `bake build --bake` bakes this app's first screen. */
  bake: boolean;
  /** `prefetch` (true when not set): automatic Frame-0 fetch() prefetch baking. */
  prefetch: boolean;
  /** Optional declarative cold-start token refresh config emitted to `manifest.json`. */
  prefetchTokenRefresh?: import('../src/config.ts').BakePrefetchTokenRefreshConfig;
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

export class ConfigError extends Error {}

/** A config path for messages: relative to the current directory when inside it, else absolute. */
function display(file: string): string {
  const rel = relative(process.cwd(), file);
  return !rel ? basename(file) : rel.startsWith('..') ? file : rel;
}

/** Node's notes about loading the config itself (type stripping is experimental; a .ts file under a
 *  package.json without "type" is reparsed as ESM): noise in bake's output, about bake's own loading. */
const QUIET = /stripTypeScriptTypes|Type Stripping|MODULE_TYPELESS_PACKAGE_JSON|Reparsing as ES module/;

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: any[]) => {
    const text = typeof warning === 'string' ? warning : `${warning.name} ${warning.message}`;
    const code = typeof rest[0] === 'object' ? rest[0]?.code : rest[1];
    if (!QUIET.test(text) && !QUIET.test(String(code ?? ''))) emit.call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return await run();
  } finally {
    process.emitWarning = emit;
  }
}

/** `import()` a config file; TypeScript without Node's type stripping goes through a stripped copy. */
async function importConfig(file: string): Promise<unknown> {
  const ts = /\.[cm]?ts$/.exec(file)?.[0];
  if (!ts || process.features.typescript) return quietly(async () => (await import(pathToFileURL(file).href)).default);
  const { stripTypeScriptTypes } = await import('node:module');
  const code = await quietly(async () => stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip' }));
  const ext = ts === '.cts' ? '.cjs' : ts === '.mts' ? '.mjs' : '.js';
  const tmp = join(dirname(file), `.${basename(file, ts)}.${process.pid}.tmp${ext}`);
  writeFileSync(tmp, code);
  try {
    return await quietly(async () => (await import(pathToFileURL(tmp).href)).default);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** `:line:column` (1-based) of offset `at` in `text`; '' for -1. */
function position(text: string, at: number): string {
  if (at < 0) return '';
  const lines = text.slice(0, at).split('\n');
  return `:${lines.length}:${lines[lines.length - 1].length + 1}`;
}

/** `:line:column` of `needle` in the file (for `file:line:col` messages). */
const locate = (text: string, needle: string) => position(text, text.indexOf(needle));

/** Checks the default export of a config file; throws a ConfigError naming the place on the first problem. */
export function validateConfig(
  value: unknown,
  file: string,
): {
  config: BakeConfig;
  targets: BakeTarget[];
  desktopPackages: DesktopTargetPackages;
  iosTarget?: ResolvedIosTarget;
  androidTarget?: ResolvedAndroidTarget;
  permissions: ResolvedPermissions;
  androidMinSdk: number;
  screens?: ResolvedScreens;
  prefetchConfig: { enabled: boolean; tokenRefresh?: import('../src/config.ts').BakePrefetchTokenRefreshConfig };
  resumable: { enabled: boolean; wake: ResumableWake };
  direct: { on: boolean; exclude: string[] };
  css: LoadedConfig['css'];
  fontSettings: LoadedConfig['fontSettings'];
  notices: NoticeComponent[];
  sourcemap: boolean;
  devtools?: ResolvedDevtoolsConfig;
  plugins: readonly BakePlugin[];
  app?: ReturnType<typeof standaloneApp>;
} {
  const name = display(file);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const fail = (where: string, what: string): never => {
    throw new ConfigError(`${name}${where}: ${what}`);
  };
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    fail(
      '',
      `the default export must be an object, such as export default defineConfig({ targets: ['web'] }), not ${value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value}`,
    );
  const config = value as Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (
      key === 'renderer' ||
      key === 'vite' ||
      key === 'targets' ||
      key === 'app' ||
      key === 'android' ||
      key === 'permissions' ||
      key === 'registries' ||
      key === 'direct' ||
      key === 'locales' ||
      key === 'screens' ||
      key === 'bake' ||
      key === 'prefetch' ||
      key === 'resumable' ||
      key === 'compiler' ||
      key === 'fonts' ||
      key === 'css' ||
      key === 'notices' ||
      key === 'sourcemap' ||
      key === 'devtools' ||
      key === 'plugins'
    )
      continue;
    const where = locate(text, key);
    if (key in PACKAGE_JSON_KEYS)
      fail(
        where,
        `"${key}" is not read from bake.config.ts yet; keep it in package.json ${PACKAGE_JSON_KEYS[key]} (docs: reference/config)`,
      );
    if (Object.hasOwn(OCTANE_APP_KEYS, key))
      fail(where, `"${key}" belongs to Octane's app bundler integration and bake does not implement it`);
    fail(where, `unknown key "${key}"; bake.config.ts has: ${KEYS}`);
  }
  const viteError = validateViteConfig(config.vite);
  if (viteError) fail(locate(text, 'vite'), viteError);
  if (config.renderer !== undefined && config.renderer !== 'react' && config.renderer !== 'octane')
    fail(locate(text, 'renderer'), `renderer must be 'react' or 'octane', received ${JSON.stringify(config.renderer)}`);
  if (config.renderer === 'react' && config.compiler !== undefined)
    fail(
      locate(text, 'compiler'),
      'compiler configures the Octane compiler. Remove compiler when using the React renderer.',
    );
  const rootDir = dirname(file);
  const {
    targets: declared,
    desktopPackages,
    iosTarget: rawIosResolved,
    androidTarget: rawAndroidResolved,
    iosConfig,
    androidConfig,
  } = validateTargets(config.targets, rootDir, text, fail);
  const topAndroid = validateAndroid(config.android, text, fail);
  if (topAndroid.explicit && rawAndroidResolved?.minSdkExplicit && topAndroid.minSdk !== rawAndroidResolved.minSdk) {
    fail(
      locate(text, 'minSdk') || locate(text, 'android'),
      `android.minSdk (${topAndroid.minSdk}) conflicts with targets android minSdk (${rawAndroidResolved.minSdk}); set one or use the same value`,
    );
  }
  const androidMinSdk = rawAndroidResolved?.minSdkExplicit ? rawAndroidResolved.minSdk : topAndroid.minSdk;
  const iosTarget: ResolvedIosTarget | undefined = declared.includes('ios')
    ? (rawIosResolved ?? {
        minimumOSVersion: IOS_MIN_OS_VERSION,
        minimumOSVersionExplicit: false,
        infoPlist: {},
      })
    : undefined;
  const androidTarget: ResolvedAndroidTarget | undefined = declared.includes('android')
    ? {
        minSdk: androidMinSdk,
        minSdkExplicit: Boolean(rawAndroidResolved?.minSdkExplicit || topAndroid.explicit),
        usesPermissions: rawAndroidResolved?.usesPermissions ?? [],
        usesFeatures: rawAndroidResolved?.usesFeatures ?? [],
      }
    : undefined;
  const sharedPermissions = validatePermissionsConfig(config.permissions, 'permissions', text, fail);
  const permissions: ResolvedPermissions = (() => {
    try {
      return resolvePermissions({
        shared: sharedPermissions,
        ios: iosConfig,
        android: androidConfig,
        targets: declared,
      });
    } catch (e) {
      const msg = (e as Error).message;
      const permMatch = /^permissions\.([A-Za-z0-9_]+)/.exec(msg);
      const where =
        (permMatch ? locate(text, permMatch[1]) : '') || locate(text, 'permissions') || locate(text, 'targets');
      return fail(where, msg);
    }
  })();
  validateRegistries(config.registries, text, fail);
  const direct = validateDirect(config.direct, text, fail);
  const css = validateCss(config.css, text, fail);
  const fontSettings = configFonts(config.fonts, rootDir, declared, (needle, message) =>
    fail(locate(text, needle) || locate(text, 'fonts'), message),
  );
  validateLocales(config.locales, declared, text, fail);
  const screens = validateScreens(config.screens, rootDir, text, fail);
  validateBake(config.bake, text, fail);
  const prefetchConfig = validatePrefetch(config.prefetch, text, fail);
  const resumable = validateResumable(
    config.resumable === undefined ? config.bake !== false : config.resumable,
    text,
    fail,
  );
  if (config.bake === false && resumable.enabled) {
    fail(
      locate(text, 'resumable') || locate(text, 'bake'),
      'resumable requires a baked first screen and conflicts with bake: false',
    );
  }
  let notices: NoticeComponent[] = [];
  try {
    notices = appEntries(config.notices, rootDir);
  } catch (e) {
    fail(
      locate(text, 'notices'),
      (e as Error).message.replace(/^bake\.config\.ts notices:\n\s*/, 'notices: ').replace(/\n\s*/g, '; '),
    );
  }
  const sourcemap = validateSourcemap(config.sourcemap, text, fail);
  const devtools = validateDevtools(config.devtools, text, fail);
  let plugins: BakePlugin[] = [];
  if (config.plugins !== undefined) {
    if (!Array.isArray(config.plugins)) {
      fail(locate(text, 'plugins'), 'plugins must be an array of BakePlugin objects');
    }
    try {
      plugins = resolvePlugins(config.plugins as readonly BakePluginOption[]);
    } catch (e) {
      fail(locate(text, 'plugins'), (e as Error).message);
    }
  }
  const app = standaloneApp(config.app, rootDir, (what) => fail(locate(text, 'app'), what));
  const hasDesktopPackaging = Boolean(
    desktopPackages.mac?.dmg ||
    desktopPackages.mac?.resources.length ||
    desktopPackages.mac?.minimumSystemVersionExplicit ||
    desktopPackages.mac?.signing ||
    desktopPackages.mac?.notarize ||
    desktopPackages.mac?.updates ||
    desktopPackages.windows?.nsis ||
    desktopPackages.windows?.msix ||
    desktopPackages.windows?.resources.length ||
    desktopPackages.windows?.signing ||
    desktopPackages.windows?.updates,
  );
  if (hasDesktopPackaging && !app) {
    fail(locate(text, 'targets'), 'desktop packaging options in targets require app in bake.config.ts');
  }
  if (app) {
    if (!declared.some((target) => target !== 'web')) fail(locate(text, 'app'), 'app settings require a native target');
    for (const target of declared) {
      if (target === 'ios' || target === 'android') app.resolveTarget(target);
      if (target === 'mac' || target === 'windows') {
        const resolved = app.resolveDesktop(target);
        if (target === 'windows' && desktopPackages.windows?.nsis && resolved.name) {
          validateWindowsProductName(resolved.name, text, fail);
        }
      }
    }
  }
  return {
    config: config as BakeConfig,
    targets: declared,
    desktopPackages,
    iosTarget,
    androidTarget,
    permissions,
    androidMinSdk,
    screens,
    prefetchConfig,
    resumable,
    direct,
    css,
    fontSettings,
    notices,
    sourcemap,
    devtools,
    plugins,
    app,
  };
}

export interface ResolvedDevtoolsConfig {
  enabled: boolean;
  open: boolean;
  port?: number;
}

function validateSourcemap(value: unknown, text: string, fail: (where: string, what: string) => never): boolean {
  if (value === undefined || value === true || value === 'hidden') return true;
  if (value === false) return false;
  fail(locate(text, 'sourcemap'), 'sourcemap must be true, false, or "hidden"');
}

function validateDevtools(
  raw: unknown,
  text: string,
  fail: (where: string, what: string) => never,
): ResolvedDevtoolsConfig | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean') {
    return { enabled: raw, open: raw };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(locate(text, 'devtools'), 'devtools must be a boolean or an object { enabled, open, port }');
  }
  const obj = raw as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (k !== 'enabled' && k !== 'open' && k !== 'port') {
      fail(locate(text, k) || locate(text, 'devtools'), `devtools: unknown key "${k}"`);
    }
  }
  const boolField = (val: unknown, name: string, fallback: boolean): boolean => {
    if (val === undefined) return fallback;
    if (typeof val !== 'boolean') {
      fail(locate(text, name) || locate(text, 'devtools'), `devtools.${name} must be a boolean`);
    }
    return val;
  };
  const enabled = boolField(obj.enabled, 'enabled', true);
  const open = boolField(obj.open, 'open', enabled);
  let port: number | undefined;
  if (obj.port !== undefined) {
    if (typeof obj.port !== 'number' || !Number.isInteger(obj.port) || obj.port < 0 || obj.port > 65535) {
      fail(locate(text, 'port') || locate(text, 'devtools'), 'devtools.port must be an integer between 0 and 65535');
    }
    port = obj.port;
  }
  return { enabled, open, port };
}

const WIN_RESERVED_NAMES = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
const MAC_RESERVED_RESOURCES = new Set([
  'bundle',
  'shell.json',
  'bakenativepackage.json',
  'appicon.icns',
  'third_party_notices.txt',
  'third_party_notices.json',
]);
const WIN_RESERVED_RESOURCES = new Set([
  'bundle',
  'shell.json',
  'bakenativepackage.json',
  'uninstall.exe',
  'hermesvm.dll',
  'bakenative_hermes.dll',
  'msvcp140.dll',
  'vcruntime140.dll',
  'vcruntime140_1.dll',
  'third_party_notices.txt',
  'third_party_notices.json',
]);
const NSIS_HOOK_MACRO_RE = /!macro\s+NSIS_HOOK_(?:PREINSTALL|POSTINSTALL|PREUNINSTALL|POSTUNINSTALL)\b/;

function validateWindowsProductName(name: string, text: string, fail: (where: string, what: string) => never) {
  const where = locate(text, 'name') || locate(text, 'app');
  if (
    name.length > 64 ||
    /[\u0000-\u001f"`$<>:/\\|?*]/.test(name) ||
    /[.\s]$/.test(name) ||
    WIN_RESERVED_NAMES.test(name)
  ) {
    fail(
      where,
      `app.name "${name}" is not valid for a Windows NSIS installer (use 1-64 characters without ", \`, $, <>:/\\|?*, trailing dot/space, or Windows reserved names)`,
    );
  }
}

function resolveContainedRelativePath(
  raw: unknown,
  field: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
  extRe?: RegExp,
  extDesc?: string,
): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    fail(where, `${field} must be ${extDesc ?? 'a relative path'}`);
  }
  if (isAbsolute(raw) || /^[a-z]:[/\\]/i.test(raw) || raw.startsWith('\\\\')) {
    fail(where, `${field} must be relative to bake.config.ts`);
  }
  if (extRe && !extRe.test(raw)) {
    fail(where, `${field} must be ${extDesc}`);
  }
  const abs = resolve(rootDir, raw);
  const rel = relative(rootDir, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    fail(where, `${field} must stay inside the app directory (got "${raw}")`);
  }
  if (!existsSync(abs)) {
    fail(where, `${field}: cannot find "${raw}" relative to bake.config.ts`);
  }
  const lst = lstatSync(abs);
  if (lst.isSymbolicLink()) {
    fail(where, `${field}: "${raw}" cannot be a symbolic link`);
  }
  const realRoot = realpathSync(rootDir);
  const realTarget = realpathSync(abs);
  const realRel = relative(realRoot, realTarget);
  if (realRel.startsWith('..') || isAbsolute(realRel)) {
    fail(where, `${field}: "${raw}" resolves outside the app directory`);
  }
  return realTarget;
}

function validateNoSymlinksAndNonEmpty(
  dir: string,
  field: string,
  where: string,
  fail: (where: string, what: string) => never,
) {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    fail(where, `${field}: cannot read directory ${dir}`);
  }
  if (!entries.length) {
    fail(where, `${field}: directory cannot be empty`);
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) {
      fail(where, `${field}: symbolic link "${entry}" is not allowed inside packaged resources`);
    }
    if (st.isDirectory()) {
      validateNoSymlinksAndNonEmpty(full, `${field}/${entry}`, where, fail);
    } else if (!st.isFile()) {
      fail(where, `${field}: "${entry}" must be a regular file or directory`);
    }
  }
}

function validateResources(
  raw: unknown,
  target: 'mac' | 'windows',
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedResource[] {
  if (raw === undefined) return [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.resources must be an object mapping destination paths to relative source paths`);
  }
  const reserved = target === 'mac' ? MAC_RESERVED_RESOURCES : WIN_RESERVED_RESOURCES;
  const seenLower = new Set<string>();
  const destList: string[] = [];
  const out: ResolvedResource[] = [];

  for (const [dest, srcRaw] of Object.entries(raw as Record<string, unknown>)) {
    const field = `${fieldPrefix}.resources[${JSON.stringify(dest)}]`;
    if (
      !dest ||
      dest.startsWith('/') ||
      dest.endsWith('/') ||
      dest.includes('\\') ||
      dest.startsWith('./') ||
      dest.includes('*')
    ) {
      fail(
        where,
        `${field}: destination key must be a clean relative path without leading "./", trailing "/", backslashes, or globs`,
      );
    }
    const segments = dest.split('/');
    for (const seg of segments) {
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(seg) || seg === '.' || seg === '..' || WIN_RESERVED_NAMES.test(seg)) {
        fail(where, `${field}: invalid destination segment "${seg}"`);
      }
    }
    const lower = dest.toLowerCase();
    if (seenLower.has(lower)) {
      fail(where, `${field}: duplicate destination path (case-insensitive collision)`);
    }
    const topLower = segments[0].toLowerCase();
    if (reserved.has(topLower) || reserved.has(lower)) {
      fail(where, `${field}: collides with a reserved ${target} bundle path "${segments[0]}"`);
    }
    for (const prev of destList) {
      const prevLower = prev.toLowerCase();
      if (lower.startsWith(`${prevLower}/`) || prevLower.startsWith(`${lower}/`)) {
        fail(where, `${field}: overlaps with resource destination "${prev}"`);
      }
    }
    seenLower.add(lower);
    destList.push(dest);

    const src = resolveContainedRelativePath(srcRaw, field, rootDir, where, fail);
    const st = lstatSync(src);
    if (st.isDirectory()) {
      validateNoSymlinksAndNonEmpty(src, field, where, fail);
      out.push({ dest, src, isDir: true });
    } else if (st.isFile()) {
      out.push({ dest, src, isDir: false });
    } else {
      fail(where, `${field}: source must be a regular file or directory`);
    }
  }
  return out;
}

function validatePoint(
  raw: unknown,
  field: string,
  where: string,
  fail: (where: string, what: string) => never,
): [number, number] | undefined {
  if (raw === undefined) return undefined;
  if (
    !Array.isArray(raw) ||
    raw.length !== 2 ||
    !raw.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 8192)
  ) {
    fail(where, `${field} must be a [x, y] pair of numbers from 0 to 8192`);
  }
  return [Math.round(raw[0]), Math.round(raw[1])];
}

function validateDmg(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedDmgInstaller | undefined {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) return { styled: false };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.dmg must be true, false, or an options object`);
  }
  const allowed = ['volumeName', 'background', 'window', 'iconSize', 'textSize', 'appPosition', 'applicationsPosition'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.dmg.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  let volumeName: string | undefined;
  if (obj.volumeName !== undefined) {
    if (typeof obj.volumeName !== 'string' || !/^(?!\s*$)[^\u0000-\u001f/:`$"]{1,64}$/.test(obj.volumeName)) {
      fail(where, `${fieldPrefix}.dmg.volumeName must be 1-64 characters without /, :, ", \`, or $`);
    }
    volumeName = obj.volumeName;
  }
  const background =
    obj.background === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.background,
          `${fieldPrefix}.dmg.background`,
          rootDir,
          where,
          fail,
          /\.(?:png|tiff?)$/i,
          'a relative .png or .tiff image path',
        );
  let win: ResolvedDmgInstaller['window'];
  if (obj.window !== undefined) {
    if (obj.window === null || typeof obj.window !== 'object' || Array.isArray(obj.window)) {
      fail(where, `${fieldPrefix}.dmg.window must be { x?, y?, width, height }`);
    }
    const w = obj.window as Record<string, unknown>;
    for (const key of Object.keys(w)) {
      if (!['x', 'y', 'width', 'height'].includes(key)) {
        fail(where, `unknown key ${fieldPrefix}.dmg.window.${key}`);
      }
    }
    const width = w.width;
    const height = w.height;
    const x = w.x ?? 200;
    const y = w.y ?? 120;
    if (typeof width !== 'number' || !Number.isSafeInteger(width) || width < 200 || width > 4096) {
      fail(where, `${fieldPrefix}.dmg.window.width must be an integer from 200 to 4096`);
    }
    if (typeof height !== 'number' || !Number.isSafeInteger(height) || height < 150 || height > 4096) {
      fail(where, `${fieldPrefix}.dmg.window.height must be an integer from 150 to 4096`);
    }
    if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0 || x > 8192) {
      fail(where, `${fieldPrefix}.dmg.window.x must be an integer from 0 to 8192`);
    }
    if (typeof y !== 'number' || !Number.isSafeInteger(y) || y < 0 || y > 8192) {
      fail(where, `${fieldPrefix}.dmg.window.y must be an integer from 0 to 8192`);
    }
    win = { x, y, width, height };
  }
  let iconSize: number | undefined;
  if (obj.iconSize !== undefined) {
    if (
      typeof obj.iconSize !== 'number' ||
      !Number.isSafeInteger(obj.iconSize) ||
      obj.iconSize < 16 ||
      obj.iconSize > 512
    ) {
      fail(where, `${fieldPrefix}.dmg.iconSize must be an integer from 16 to 512`);
    }
    iconSize = obj.iconSize;
  }
  let textSize: number | undefined;
  if (obj.textSize !== undefined) {
    if (
      typeof obj.textSize !== 'number' ||
      !Number.isSafeInteger(obj.textSize) ||
      obj.textSize < 10 ||
      obj.textSize > 16
    ) {
      fail(where, `${fieldPrefix}.dmg.textSize must be an integer from 10 to 16`);
    }
    textSize = obj.textSize;
  }
  const appPosition = validatePoint(obj.appPosition, `${fieldPrefix}.dmg.appPosition`, where, fail);
  const applicationsPosition = validatePoint(
    obj.applicationsPosition,
    `${fieldPrefix}.dmg.applicationsPosition`,
    where,
    fail,
  );
  const styled = Boolean(
    background || win || iconSize !== undefined || textSize !== undefined || appPosition || applicationsPosition,
  );
  return { volumeName, background, window: win, iconSize, textSize, appPosition, applicationsPosition, styled };
}

function validateNsis(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedNsisInstaller | undefined {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) return { mode: 'generated', installMode: 'perUser' };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.nsis must be true, false, or an options object`);
  }
  const allowed = ['installMode', 'hooks', 'script'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.nsis.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  if (obj.script !== undefined) {
    if (obj.installMode !== undefined || obj.hooks !== undefined) {
      fail(where, `${fieldPrefix}.nsis.script cannot be combined with installMode or hooks`);
    }
    const script = resolveContainedRelativePath(
      obj.script,
      `${fieldPrefix}.nsis.script`,
      rootDir,
      where,
      fail,
      /\.nsi$/i,
      'a relative .nsi script path',
    );
    return { mode: 'script', script };
  }
  const installMode = obj.installMode ?? 'perUser';
  if (installMode !== 'perUser' && installMode !== 'perMachine') {
    fail(where, `${fieldPrefix}.nsis.installMode must be 'perUser' or 'perMachine'`);
  }
  let hooks: string | undefined;
  if (obj.hooks !== undefined) {
    hooks = resolveContainedRelativePath(
      obj.hooks,
      `${fieldPrefix}.nsis.hooks`,
      rootDir,
      where,
      fail,
      /\.nsh$/i,
      'a relative .nsh hooks file path',
    );
    const body = readFileSync(hooks, 'utf8');
    if (!NSIS_HOOK_MACRO_RE.test(body)) {
      fail(
        where,
        `${fieldPrefix}.nsis.hooks (${obj.hooks}) must define at least one of NSIS_HOOK_PREINSTALL, NSIS_HOOK_POSTINSTALL, NSIS_HOOK_PREUNINSTALL, or NSIS_HOOK_POSTUNINSTALL`,
      );
    }
  }
  return { mode: 'generated', installMode, hooks };
}

function validateMacSigning(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedMacSigning | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.signing must be an object { identity?, entitlements?, hardenedRuntime?, timestamp? }`);
  }
  const allowed = ['identity', 'entitlements', 'hardenedRuntime', 'timestamp'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.signing.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  let identity: string | undefined;
  if (obj.identity !== undefined) {
    if (typeof obj.identity !== 'string' || !obj.identity.trim() || /[\u0000-\u001f]/.test(obj.identity)) {
      fail(where, `${fieldPrefix}.signing.identity must be a non-empty single-line signing identity`);
    }
    identity = obj.identity.trim();
  }
  const entitlements =
    obj.entitlements === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.entitlements,
          `${fieldPrefix}.signing.entitlements`,
          rootDir,
          where,
          fail,
          /\.plist$/i,
          'a relative .plist entitlements file path',
        );
  if (obj.hardenedRuntime !== undefined && typeof obj.hardenedRuntime !== 'boolean') {
    fail(where, `${fieldPrefix}.signing.hardenedRuntime must be a boolean`);
  }
  if (obj.timestamp !== undefined && typeof obj.timestamp !== 'boolean') {
    fail(where, `${fieldPrefix}.signing.timestamp must be a boolean`);
  }
  return {
    identity,
    entitlements,
    hardenedRuntime: obj.hardenedRuntime ?? true,
    timestamp: obj.timestamp ?? true,
  };
}

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function validateMacNotarize(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedMacNotarize | undefined {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) return { passwordEnv: 'BAKE_APPLE_PASSWORD' };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.notarize must be true, false, or an options object`);
  }
  const allowed = ['keychainProfile', 'appleId', 'teamId', 'passwordEnv', 'apiKey', 'apiKeyId', 'apiIssuer'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.notarize.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  const strOpt = (key: string): string | undefined => {
    const v = obj[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !v.trim() || /[\u0000-\u001f]/.test(v)) {
      fail(where, `${fieldPrefix}.notarize.${key} must be a non-empty single-line string`);
    }
    return v.trim();
  };
  const keychainProfile = strOpt('keychainProfile');
  const appleId = strOpt('appleId');
  const teamId = strOpt('teamId');
  const passwordEnv = strOpt('passwordEnv') ?? 'BAKE_APPLE_PASSWORD';
  if (!ENV_NAME_RE.test(passwordEnv)) {
    fail(where, `${fieldPrefix}.notarize.passwordEnv must be a valid environment variable name`);
  }
  const apiKey =
    obj.apiKey === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.apiKey,
          `${fieldPrefix}.notarize.apiKey`,
          rootDir,
          where,
          fail,
          /\.p8$/i,
          'a relative .p8 App Store Connect API key path',
        );
  const apiKeyId = strOpt('apiKeyId');
  const apiIssuer = strOpt('apiIssuer');
  return { keychainProfile, appleId, teamId, passwordEnv, apiKey, apiKeyId, apiIssuer };
}

function validateWindowsSigning(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedWindowsSigning | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.signing must be an object`);
  }
  const allowed = [
    'certificateFile',
    'certificatePasswordEnv',
    'certificateSha1',
    'certificateSubjectName',
    'digestAlgorithm',
    'timestampUrl',
    'description',
    'descriptionUrl',
    'signCommand',
  ];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.signing.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  const certificateFile =
    obj.certificateFile === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.certificateFile,
          `${fieldPrefix}.signing.certificateFile`,
          rootDir,
          where,
          fail,
          /\.(?:pfx|p12)$/i,
          'a relative .pfx or .p12 certificate path',
        );
  const certificatePasswordEnv =
    obj.certificatePasswordEnv === undefined ? 'BAKE_WINDOWS_CERT_PASSWORD' : obj.certificatePasswordEnv;
  if (typeof certificatePasswordEnv !== 'string' || !ENV_NAME_RE.test(certificatePasswordEnv)) {
    fail(where, `${fieldPrefix}.signing.certificatePasswordEnv must be a valid environment variable name`);
  }
  let certificateSha1: string | undefined;
  if (obj.certificateSha1 !== undefined) {
    if (typeof obj.certificateSha1 !== 'string' || !/^[0-9a-f]{40}$/i.test(obj.certificateSha1.trim())) {
      fail(where, `${fieldPrefix}.signing.certificateSha1 must be a 40-character hex SHA-1 thumbprint`);
    }
    certificateSha1 = obj.certificateSha1.trim();
  }
  let certificateSubjectName: string | undefined;
  if (obj.certificateSubjectName !== undefined) {
    if (
      typeof obj.certificateSubjectName !== 'string' ||
      !obj.certificateSubjectName.trim() ||
      /[\u0000-\u001f]/.test(obj.certificateSubjectName)
    ) {
      fail(where, `${fieldPrefix}.signing.certificateSubjectName must be a non-empty single-line string`);
    }
    certificateSubjectName = obj.certificateSubjectName.trim();
  }
  const digestAlgorithm = (obj.digestAlgorithm ?? 'sha256') as WindowsDigestAlgorithm;
  if (digestAlgorithm !== 'sha256' && digestAlgorithm !== 'sha384' && digestAlgorithm !== 'sha512') {
    fail(where, `${fieldPrefix}.signing.digestAlgorithm must be 'sha256', 'sha384', or 'sha512'`);
  }
  let timestampUrl: string | undefined = DEFAULT_WINDOWS_TIMESTAMP_URL;
  if (obj.timestampUrl === false) {
    timestampUrl = undefined;
  } else if (obj.timestampUrl !== undefined) {
    if (typeof obj.timestampUrl !== 'string' || !/^https?:\/\/\S+$/i.test(obj.timestampUrl.trim())) {
      fail(where, `${fieldPrefix}.signing.timestampUrl must be an http:// or https:// URL, or false`);
    }
    timestampUrl = obj.timestampUrl.trim();
  }
  let description: string | undefined;
  if (obj.description !== undefined) {
    if (typeof obj.description !== 'string' || !obj.description.trim() || /[\u0000-\u001f]/.test(obj.description)) {
      fail(where, `${fieldPrefix}.signing.description must be a non-empty single-line string`);
    }
    description = obj.description.trim();
  }
  let descriptionUrl: string | undefined;
  if (obj.descriptionUrl !== undefined) {
    if (typeof obj.descriptionUrl !== 'string' || !/^https?:\/\/\S+$/i.test(obj.descriptionUrl.trim())) {
      fail(where, `${fieldPrefix}.signing.descriptionUrl must be an http:// or https:// URL`);
    }
    descriptionUrl = obj.descriptionUrl.trim();
  }
  let signCommand: string[] | undefined;
  if (obj.signCommand !== undefined) {
    if (
      !Array.isArray(obj.signCommand) ||
      !obj.signCommand.length ||
      !obj.signCommand.every((part) => typeof part === 'string' && part.length > 0)
    ) {
      fail(where, `${fieldPrefix}.signing.signCommand must be a non-empty array of strings containing "{file}"`);
    }
    if (!(obj.signCommand as string[]).some((part) => part.includes('{file}'))) {
      fail(where, `${fieldPrefix}.signing.signCommand must include the "{file}" placeholder`);
    }
    signCommand = [...(obj.signCommand as string[])];
  }
  const certSources = [certificateFile, certificateSha1, certificateSubjectName].filter(Boolean);
  if (certSources.length > 1) {
    fail(
      where,
      `${fieldPrefix}.signing accepts only one of certificateFile, certificateSha1, or certificateSubjectName`,
    );
  }
  return {
    certificateFile,
    certificatePasswordEnv,
    certificateSha1,
    certificateSubjectName,
    digestAlgorithm,
    timestampUrl,
    description,
    descriptionUrl,
    signCommand,
  };
}

const MSIX_VERSION_RE = /^\d+\.\d+\.\d+\.\d+$/;

function validateMsix(
  raw: unknown,
  fieldPrefix: string,
  rootDir: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedMsixInstaller | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.msix must be an options object with { publisher, ... }`);
  }
  const allowed = ['identityName', 'publisher', 'publisherDisplayName', 'logo', 'minVersion', 'maxVersionTested'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.msix.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  if (typeof obj.publisher !== 'string' || !isValidMsixPublisher(obj.publisher)) {
    fail(
      where,
      `${fieldPrefix}.msix.publisher must be an X.500 distinguished name matching your certificate (e.g. "CN=Example Studio")`,
    );
  }
  let identityName: string | undefined;
  if (obj.identityName !== undefined) {
    if (typeof obj.identityName !== 'string' || !isValidMsixIdentityName(obj.identityName)) {
      fail(where, `${fieldPrefix}.msix.identityName must be 3-50 ASCII letters, digits, dots, or hyphens`);
    }
    identityName = obj.identityName;
  }
  let publisherDisplayName: string | undefined;
  if (obj.publisherDisplayName !== undefined) {
    if (
      typeof obj.publisherDisplayName !== 'string' ||
      !obj.publisherDisplayName.trim() ||
      /[\u0000-\u001f]/.test(obj.publisherDisplayName)
    ) {
      fail(where, `${fieldPrefix}.msix.publisherDisplayName must be a non-empty single-line string`);
    }
    publisherDisplayName = obj.publisherDisplayName.trim();
  }
  const logo =
    obj.logo === undefined
      ? undefined
      : resolveContainedRelativePath(
          obj.logo,
          `${fieldPrefix}.msix.logo`,
          rootDir,
          where,
          fail,
          /\.png$/i,
          'a relative .png logo path',
        );
  const minVersion = obj.minVersion === undefined ? '10.0.19041.0' : obj.minVersion;
  if (typeof minVersion !== 'string' || !MSIX_VERSION_RE.test(minVersion)) {
    fail(where, `${fieldPrefix}.msix.minVersion must be a 4-part Windows version such as '10.0.19041.0'`);
  }
  const maxVersionTested = obj.maxVersionTested === undefined ? '10.0.26100.0' : obj.maxVersionTested;
  if (typeof maxVersionTested !== 'string' || !MSIX_VERSION_RE.test(maxVersionTested)) {
    fail(where, `${fieldPrefix}.msix.maxVersionTested must be a 4-part Windows version such as '10.0.26100.0'`);
  }
  return {
    identityName,
    publisher: obj.publisher.trim(),
    publisherDisplayName,
    logo,
    minVersion,
    maxVersionTested,
  };
}

function validateDesktopUpdates(
  raw: unknown,
  target: 'mac' | 'windows',
  fieldPrefix: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedDesktopUpdates | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.updates must be an object { url, channel?, pubKey?, manifest? }`);
  }
  const allowed = ['url', 'channel', 'pubKey', 'manifest'];
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail(where, `unknown key ${fieldPrefix}.updates.${key}; allowed: ${allowed.join(', ')}`);
    }
  }
  if (typeof obj.url !== 'string' || !obj.url.trim()) {
    fail(where, `${fieldPrefix}.updates.url must be an https:// URL`);
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(obj.url.trim());
  } catch {
    fail(where, `${fieldPrefix}.updates.url must be a valid https:// URL`);
  }
  if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname || parsedUrl.search || parsedUrl.hash) {
    fail(where, `${fieldPrefix}.updates.url must be an https:// base URL without query or fragment`);
  }
  const channel = obj.channel === undefined ? 'stable' : obj.channel;
  if (typeof channel !== 'string' || !/^[a-z][a-z0-9._-]{0,31}$/i.test(channel)) {
    fail(where, `${fieldPrefix}.updates.channel must be a simple channel name such as 'stable' or 'beta'`);
  }
  let pubKey: string | undefined;
  if (obj.pubKey !== undefined) {
    if (typeof obj.pubKey !== 'string' || !obj.pubKey.trim() || /[\u0000-\u001f]/.test(obj.pubKey)) {
      fail(where, `${fieldPrefix}.updates.pubKey must be a non-empty single-line string`);
    }
    pubKey = obj.pubKey.trim();
  }
  const defaultManifest = target === 'mac' ? 'latest-mac.json' : 'latest-windows.json';
  const manifest = obj.manifest === undefined ? defaultManifest : obj.manifest;
  if (typeof manifest !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(manifest)) {
    fail(where, `${fieldPrefix}.updates.manifest must be a plain .json filename such as '${defaultManifest}'`);
  }
  return {
    url: obj.url.trim().replace(/\/+$/, ''),
    channel,
    pubKey,
    manifest,
  };
}

const IDENTIFIER_KEY_RE = /^[A-Za-z0-9._-]+$/;
const IOS_INFO_PLIST_KEY_RE = /^[A-Za-z0-9._~-]+$/;

function validatePermissionsConfig(
  raw: unknown,
  fieldPrefix: string,
  text: string,
  fail: (where: string, what: string) => never,
  fallbackWhere?: string,
): BakePermissionsConfig | undefined {
  if (raw === undefined) return undefined;
  const at = fallbackWhere || locate(text, 'permissions');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(
      at,
      `${fieldPrefix} must be an object mapping permission names (${BAKE_PERMISSION_NAMES.join(', ')}) to usage strings, booleans, or { usage, ios, android }`,
    );
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const where = locate(text, key) || at;
    if (!isBakePermissionName(key)) {
      fail(where, `unknown permission "${key}" in ${fieldPrefix}; allowed: ${BAKE_PERMISSION_NAMES.join(', ')}`);
    }
    if (typeof val === 'boolean') {
      out[key] = val;
      continue;
    }
    if (typeof val === 'string') {
      if (!val.trim()) {
        fail(where, `${fieldPrefix}.${key} usage description must be a non-empty string`);
      }
      out[key] = val;
      continue;
    }
    if (val === null || typeof val !== 'object' || Array.isArray(val)) {
      fail(where, `${fieldPrefix}.${key} must be a boolean, a usage string, or { usage?, ios?, android? }`);
    }
    const obj = val as Record<string, unknown>;
    const allowed = ['usage', 'ios', 'android'];
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) {
        fail(locate(text, k) || where, `unknown key ${fieldPrefix}.${key}.${k}; allowed: ${allowed.join(', ')}`);
      }
    }
    if (obj.usage !== undefined && (typeof obj.usage !== 'string' || !obj.usage.trim())) {
      fail(locate(text, 'usage') || where, `${fieldPrefix}.${key}.usage must be a non-empty string`);
    }
    if (obj.ios !== undefined && obj.ios !== false && (typeof obj.ios !== 'string' || !obj.ios.trim())) {
      fail(locate(text, 'ios') || where, `${fieldPrefix}.${key}.ios must be a non-empty string or false`);
    }
    if (obj.android !== undefined && obj.android !== false) {
      if (typeof obj.android === 'string') {
        if (!IDENTIFIER_KEY_RE.test(obj.android)) {
          fail(
            locate(text, 'android') || where,
            `${fieldPrefix}.${key}.android must be a valid Android permission name (e.g. 'android.permission.CAMERA')`,
          );
        }
      } else if (Array.isArray(obj.android)) {
        if (!obj.android.length || obj.android.some((p) => typeof p !== 'string' || !IDENTIFIER_KEY_RE.test(p))) {
          fail(
            locate(text, 'android') || where,
            `${fieldPrefix}.${key}.android must be a non-empty array of valid Android permission names`,
          );
        }
      } else {
        fail(
          locate(text, 'android') || where,
          `${fieldPrefix}.${key}.android must be a permission name, an array of permission names, or false`,
        );
      }
    }
    out[key] = obj;
  }
  return out as BakePermissionsConfig;
}

function validateIosInfoPlistValue(
  val: unknown,
  path: string,
  where: string,
  fail: (where: string, what: string) => never,
): BakeIosInfoPlistValue {
  if (typeof val === 'string' || typeof val === 'boolean') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (Array.isArray(val)) {
    return val.map((item, idx) => validateIosInfoPlistValue(item, `${path}[${idx}]`, where, fail));
  }
  if (val !== null && typeof val === 'object') {
    const out: Record<string, BakeIosInfoPlistValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (!IOS_INFO_PLIST_KEY_RE.test(k)) {
        fail(where, `${path}: invalid Info.plist key "${k}"`);
      }
      out[k] = validateIosInfoPlistValue(v, `${path}.${k}`, where, fail);
    }
    return out;
  }
  fail(where, `${path} must be a string, boolean, finite number, array, or dictionary`);
}

function validateIosInfoPlist(
  raw: unknown,
  fieldPrefix: string,
  where: string,
  fail: (where: string, what: string) => never,
): Record<string, BakeIosInfoPlistValue> {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.infoPlist must be an object mapping Info.plist keys to plist values`);
  }
  const out: Record<string, BakeIosInfoPlistValue> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!IOS_INFO_PLIST_KEY_RE.test(key)) {
      fail(where, `${fieldPrefix}.infoPlist: invalid Info.plist key "${key}"`);
    }
    out[key] = validateIosInfoPlistValue(val, `${fieldPrefix}.infoPlist.${key}`, where, fail);
  }
  return out;
}

function validateAndroidUsesPermissions(
  raw: unknown,
  fieldPrefix: string,
  where: string,
  fail: (where: string, what: string) => never,
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.usesPermissions must be an array of Android permission names`);
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (typeof entry !== 'string' || !IDENTIFIER_KEY_RE.test(entry)) {
      fail(
        where,
        `${fieldPrefix}.usesPermissions[${i}] must be a valid Android permission name (e.g. 'android.permission.CAMERA'), not ${JSON.stringify(entry)}`,
      );
    }
    out.push(entry);
  }
  return out;
}

function validateAndroidUsesFeatures(
  raw: unknown,
  fieldPrefix: string,
  where: string,
  fail: (where: string, what: string) => never,
): ResolvedAndroidFeature[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    fail(where, `${fieldPrefix}.usesFeatures must be an array of { name, required? } objects`);
  }
  const out: ResolvedAndroidFeature[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(where, `${fieldPrefix}.usesFeatures[${i}] must be an object { name, required? }`);
    }
    const obj = entry as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (k !== 'name' && k !== 'required') {
        fail(where, `unknown key ${fieldPrefix}.usesFeatures[${i}].${k}; allowed: name, required`);
      }
    }
    if (typeof obj.name !== 'string' || !IDENTIFIER_KEY_RE.test(obj.name)) {
      fail(
        where,
        `${fieldPrefix}.usesFeatures[${i}].name must be a valid Android feature name (e.g. 'android.hardware.camera')`,
      );
    }
    if (obj.required !== undefined && typeof obj.required !== 'boolean') {
      fail(where, `${fieldPrefix}.usesFeatures[${i}].required must be a boolean`);
    }
    out.push({ name: obj.name, required: obj.required ?? false });
  }
  return out;
}

function validateTargets(
  rawTargets: unknown,
  rootDir: string,
  text: string,
  fail: (where: string, what: string) => never,
): {
  targets: BakeTarget[];
  desktopPackages: DesktopTargetPackages;
  iosTarget?: ResolvedIosTarget;
  androidTarget?: ResolvedAndroidTarget;
  iosConfig?: BakeIosTarget;
  androidConfig?: BakeAndroidTarget;
} {
  if (rawTargets === undefined) {
    return { targets: [...DEFAULT_CONFIG_TARGETS], desktopPackages: {} };
  }
  let cursor = Math.max(0, text.indexOf('targets'));
  if (!Array.isArray(rawTargets)) {
    fail(
      locate(text, 'targets'),
      `targets must be an array of ${TARGETS.join(', ')}, not ${JSON.stringify(rawTargets)}`,
    );
  }
  if (!rawTargets.length) {
    fail(locate(text, 'targets'), `targets is empty; list the platforms the app ships on: ${TARGETS.join(', ')}`);
  }

  const seen = new Set<BakeTarget>();
  const targets: BakeTarget[] = [];
  const desktopPackages: DesktopTargetPackages = {};
  let iosTarget: ResolvedIosTarget | undefined;
  let androidTarget: ResolvedAndroidTarget | undefined;
  let iosConfig: BakeIosTarget | undefined;
  let androidConfig: BakeAndroidTarget | undefined;
  const WRONG_HOME_KEYS: Record<string, (target: string) => string> = {
    appId: (t) => `app.${t}.appId`,
    icon: (t) => `app.${t}.icon`,
    splash: (t) => `app.${t}.splash`,
    adaptiveIcon: () => 'app.android.adaptiveIcon',
    name: () => 'app.name',
    publisher: () => 'app.publisher',
    copyright: () => 'app.copyright',
    window: () => 'app.desktop.window',
    tray: () => 'app.desktop.tray',
  };

  rawTargets.forEach((entry, i) => {
    const locateEntry = (needle: string) => {
      const found = [`'${needle}'`, `"${needle}"`, needle]
        .map((n) => text.indexOf(n, cursor))
        .filter((pos) => pos >= 0);
      const at = found.length ? Math.min(...found) : -1;
      if (at >= 0) cursor = at + needle.length;
      return position(text, at) || locate(text, 'targets');
    };

    if (typeof entry === 'string') {
      const where = locateEntry(entry);
      if (!(TARGETS as readonly string[]).includes(entry)) {
        fail(where, `targets[${i}]: ${JSON.stringify(entry)} is not a target; use ${TARGETS.join(', ')}`);
      }
      const target = entry as BakeTarget;
      if (seen.has(target)) fail(where, `targets[${i}]: "${target}" is listed twice`);
      seen.add(target);
      targets.push(target);
      return;
    }

    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      const where = locateEntry(JSON.stringify(entry));
      fail(where, `targets[${i}]: ${JSON.stringify(entry)} is not a target; use ${TARGETS.join(', ')}`);
    }

    const obj = entry as Record<string, unknown>;
    const rawName = obj.target;
    const where = typeof rawName === 'string' ? locateEntry(rawName) : locateEntry('target');
    if (typeof rawName !== 'string' || !(TARGETS as readonly string[]).includes(rawName)) {
      fail(where, `targets[${i}].target: ${JSON.stringify(rawName)} is not a target; use ${TARGETS.join(', ')}`);
    }
    const target = rawName as BakeTarget;
    if (seen.has(target)) fail(where, `targets[${i}]: "${target}" is listed twice`);
    seen.add(target);
    targets.push(target);

    if (target === 'web') {
      fail(where, `targets[${i}]: "${target}" does not accept target-level options; use the string '${target}'`);
    }

    const ALLOWED_BY_TARGET: Record<Exclude<BakeTarget, 'web'>, string[]> = {
      ios: ['target', 'minimumOSVersion', 'permissions', 'infoPlist'],
      android: ['target', 'minSdk', 'permissions', 'usesPermissions', 'usesFeatures'],
      mac: ['target', 'dmg', 'minimumSystemVersion', 'resources', 'signing', 'notarize', 'updates'],
      windows: ['target', 'nsis', 'msix', 'resources', 'signing', 'updates'],
    };
    const allowed = ALLOWED_BY_TARGET[target];
    for (const key of Object.keys(obj)) {
      if (allowed.includes(key)) continue;
      if (key in WRONG_HOME_KEYS) {
        fail(where, `targets[${i}].${key} belongs in ${WRONG_HOME_KEYS[key](target)}`);
      }
      if (key === 'nsis' || key === 'msix') {
        fail(where, `targets[${i}].${key} only applies to the 'windows' target`);
      }
      if (key === 'dmg' || key === 'minimumSystemVersion' || key === 'notarize') {
        fail(where, `targets[${i}].${key} only applies to the 'mac' target`);
      }
      if (key === 'signing' || key === 'updates') {
        fail(where, `targets[${i}].${key} only applies to desktop targets ('mac', 'windows')`);
      }
      if (key === 'minimumOSVersion' || key === 'infoPlist') {
        fail(where, `targets[${i}].${key} only applies to the 'ios' target`);
      }
      if (key === 'minSdk' || key === 'usesPermissions' || key === 'usesFeatures') {
        fail(where, `targets[${i}].${key} only applies to the 'android' target`);
      }
      fail(where, `unknown key targets[${i}].${key}; allowed for '${target}': ${allowed.join(', ')}`);
    }

    const prefix = `targets[${i}]`;
    if (target === 'ios') {
      let minimumOSVersion = IOS_MIN_OS_VERSION;
      let minimumOSVersionExplicit = false;
      if (obj.minimumOSVersion !== undefined) {
        if (typeof obj.minimumOSVersion !== 'string' || !/^\d+\.\d+(?:\.\d+)?$/.test(obj.minimumOSVersion)) {
          fail(where, `${prefix}.minimumOSVersion must be an iOS version such as '16.0'`);
        }
        const major = Number(obj.minimumOSVersion.split('.')[0]);
        if (!Number.isSafeInteger(major) || major < 16) {
          fail(where, `${prefix}.minimumOSVersion must be 16.0 or later (got '${obj.minimumOSVersion}')`);
        }
        minimumOSVersion = obj.minimumOSVersion;
        minimumOSVersionExplicit = true;
      }
      const targetPerms = validatePermissionsConfig(obj.permissions, `${prefix}.permissions`, text, fail, where);
      const infoPlist = validateIosInfoPlist(obj.infoPlist, prefix, where, fail);
      iosTarget = { minimumOSVersion, minimumOSVersionExplicit, infoPlist };
      iosConfig = {
        target: 'ios',
        ...(minimumOSVersionExplicit ? { minimumOSVersion } : {}),
        ...(targetPerms ? { permissions: targetPerms } : {}),
        ...(Object.keys(infoPlist).length ? { infoPlist } : {}),
      };
    } else if (target === 'android') {
      let minSdk = ANDROID_MIN_SDK;
      let minSdkExplicit = false;
      if (obj.minSdk !== undefined) {
        const sdk = obj.minSdk;
        if (typeof sdk !== 'number' || !Number.isInteger(sdk) || sdk < ANDROID_MIN_SDK || sdk > ANDROID_MAX_SDK) {
          fail(
            locate(text, 'minSdk') || where,
            `${prefix}.minSdk must be an API level from ${ANDROID_MIN_SDK} (the BakeNative host's minimum) to ${ANDROID_MAX_SDK}, not ${JSON.stringify(sdk)}`,
          );
        }
        minSdk = sdk;
        minSdkExplicit = true;
      }
      const targetPerms = validatePermissionsConfig(obj.permissions, `${prefix}.permissions`, text, fail, where);
      const usesPermissions = validateAndroidUsesPermissions(obj.usesPermissions, prefix, where, fail);
      const usesFeatures = validateAndroidUsesFeatures(obj.usesFeatures, prefix, where, fail);
      androidTarget = { minSdk, minSdkExplicit, usesPermissions, usesFeatures };
      androidConfig = {
        target: 'android',
        ...(minSdkExplicit ? { minSdk } : {}),
        ...(targetPerms ? { permissions: targetPerms } : {}),
        ...(usesPermissions.length ? { usesPermissions } : {}),
        ...(usesFeatures.length ? { usesFeatures } : {}),
      };
    } else if (target === 'mac') {
      let minimumSystemVersion = '14.0';
      let minimumSystemVersionExplicit = false;
      if (obj.minimumSystemVersion !== undefined) {
        if (typeof obj.minimumSystemVersion !== 'string' || !/^\d+\.\d+(?:\.\d+)?$/.test(obj.minimumSystemVersion)) {
          fail(where, `${prefix}.minimumSystemVersion must be a macOS version such as '14.0'`);
        }
        const major = Number(obj.minimumSystemVersion.split('.')[0]);
        if (!Number.isSafeInteger(major) || major < 14) {
          fail(where, `${prefix}.minimumSystemVersion must be 14.0 or later (got '${obj.minimumSystemVersion}')`);
        }
        minimumSystemVersion = obj.minimumSystemVersion;
        minimumSystemVersionExplicit = true;
      }
      desktopPackages.mac = {
        dmg: validateDmg(obj.dmg, prefix, rootDir, where, fail),
        minimumSystemVersion,
        minimumSystemVersionExplicit,
        resources: validateResources(obj.resources, 'mac', prefix, rootDir, where, fail),
        signing: validateMacSigning(obj.signing, prefix, rootDir, where, fail),
        notarize: validateMacNotarize(obj.notarize, prefix, rootDir, where, fail),
        updates: validateDesktopUpdates(obj.updates, 'mac', prefix, where, fail),
      };
    } else {
      desktopPackages.windows = {
        nsis: validateNsis(obj.nsis, prefix, rootDir, where, fail),
        msix: validateMsix(obj.msix, prefix, rootDir, where, fail),
        resources: validateResources(obj.resources, 'windows', prefix, rootDir, where, fail),
        signing: validateWindowsSigning(obj.signing, prefix, rootDir, where, fail),
        updates: validateDesktopUpdates(obj.updates, 'windows', prefix, where, fail),
      };
    }
  });

  return { targets, desktopPackages, iosTarget, androidTarget, iosConfig, androidConfig };
}

/** `direct`: true / false, or { exclude: [glob, ...] }. */
function validateDirect(
  direct: unknown,
  text: string,
  fail: (where: string, what: string) => never,
): { on: boolean; exclude: string[] } {
  if (direct === undefined || direct === true) return { on: true, exclude: [] };
  if (direct === false) return { on: false, exclude: [] };
  const at = locate(text, 'direct');
  const d = direct as Record<string, unknown> | null;
  if (d === null || typeof d !== 'object' || Array.isArray(d) || Object.keys(d).some((k) => k !== 'exclude'))
    fail(at, `direct must be true, false or { exclude: ['src/legacy/**'] }, not ${JSON.stringify(direct)}`);
  const exclude = d!.exclude ?? [];
  if (!Array.isArray(exclude) || exclude.some((g) => typeof g !== 'string' || g === ''))
    fail(
      locate(text, 'exclude') || at,
      `direct.exclude must be an array of globs relative to the app root, not ${JSON.stringify(exclude)}`,
    );
  return { on: true, exclude: exclude as string[] };
}

/** `css`: { webOnly: ['background-clip', ':has()', ...] }. */
function validateCss(css: unknown, text: string, fail: (where: string, what: string) => never): { webOnly: string[] } {
  if (css === undefined) return { webOnly: [] };
  const at = locate(text, 'css');
  const c = css as Record<string, unknown> | null;
  if (c === null || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some((k) => k !== 'webOnly'))
    fail(at, `css must be { webOnly: ['background-clip', ':has()'] }, not ${JSON.stringify(css)}`);
  const webOnly = c!.webOnly ?? [];
  if (!Array.isArray(webOnly) || webOnly.some((entry) => typeof entry !== 'string' || !entry.trim()))
    fail(
      locate(text, 'webOnly') || at,
      `css.webOnly must be an array of properties, declarations, pseudo-classes, pseudo-elements or at-rules, not ${JSON.stringify(webOnly)}`,
    );
  return { webOnly: (webOnly as string[]).map((entry) => entry.trim()) };
}

/** `registries`: { alias: 'https://…' | directory }, aliases in lowercase letters, digits and dashes. */
function validateRegistries(registries: unknown, text: string, fail: (where: string, what: string) => never) {
  if (registries === undefined) return;
  const at = locate(text, 'registries');
  if (registries === null || typeof registries !== 'object' || Array.isArray(registries))
    fail(
      at,
      `registries must be an object, such as registries: { acme: 'https://example.com/registry' }, not ${JSON.stringify(registries)}`,
    );
  for (const [alias, location] of Object.entries(registries as Record<string, unknown>)) {
    if (!/^[a-z][a-z0-9-]*$/.test(alias))
      fail(locate(text, alias) || at, `registries: "${alias}" is not an alias (lowercase letters, digits and dashes)`);
    if (typeof location === 'string' && location) continue;
    const r = location as Record<string, unknown> | null;
    const ok =
      r !== null &&
      typeof r === 'object' &&
      !Array.isArray(r) &&
      typeof r.url === 'string' &&
      r.url !== '' &&
      Object.keys(r).every((k) => k === 'url' || k === 'headers') &&
      (r.headers === undefined ||
        (typeof r.headers === 'object' &&
          r.headers !== null &&
          Object.values(r.headers).every((v) => typeof v === 'string')));
    if (!ok)
      fail(
        locate(text, alias) || at,
        `registries.${alias} must be a URL or a directory, or { url, headers } with string headers, not ${JSON.stringify(location)}`,
      );
  }
}

/** The targets that do not lay out right to left yet (bake-css RTL_PENDING_TARGETS). */
const RTL_PENDING_TARGETS = ['windows'];

/** `locales`: distinct BCP 47 language tags, at least one; a right-to-left one only when no
 *  declared target is still without right-to-left layout. */
function validateLocales(
  locales: unknown,
  targets: string[],
  text: string,
  fail: (where: string, what: string) => never,
) {
  if (locales === undefined) return;
  const at = locate(text, 'locales');
  if (!Array.isArray(locales) || !locales.length)
    fail(
      at,
      `locales must be a non-empty array of language tags, such as locales: ['en', 'ko'], not ${JSON.stringify(locales)}`,
    );
  const seen = new Set<string>();
  (locales as unknown[]).forEach((tag, i) => {
    const where =
      (typeof tag === 'string' && locate(text, `'${tag}'`)) ||
      (typeof tag === 'string' && locate(text, `"${tag}"`)) ||
      at;
    if (typeof tag !== 'string' || !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(tag))
      fail(where, `locales[${i}]: ${JSON.stringify(tag)} is not a BCP 47 language tag (en, ko, zh-Hant, pt-BR)`);
    const key = (tag as string).toLowerCase();
    if (seen.has(key)) fail(where, `locales[${i}]: "${tag}" is listed twice`);
    seen.add(key);
    const pending = targets.filter((t) => RTL_PENDING_TARGETS.includes(t));
    if (isRtl(tag as string) && pending.length)
      fail(
        where,
        `locales[${i}]: "${tag}" is written right to left, and ${pending.join(' and ')} ${pending.length > 1 ? 'do' : 'does'} not lay out right-to-left text yet; a first screen would be baked left to right. Declare targets without ${pending.join(', ')}, or leave "${tag}" out for now`,
      );
  });
}

/** Valid URL/filename-safe launch screen identifier: lowercase alphanumeric, `_`, `-`, starting with `[a-z0-9]`. */
const SCREEN_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const SCREEN_ENTRY_EXT_RE = /\.(?:tsx|tsrx|jsx|js|mjs|ts)$/i;

/**
 * `screens`: either a non-empty array of unique screen IDs (first is default) or a non-empty map
 * of screen ID -> `{ entry?: string; default?: boolean }` (at most one `default: true`).
 */
function validateScreens(
  raw: unknown,
  rootDir: string,
  text: string,
  fail: (where: string, what: string) => never,
): ResolvedScreens | undefined {
  if (raw === undefined) return undefined;
  const at = locate(text, 'screens');

  if (Array.isArray(raw)) {
    if (!raw.length) {
      fail(at, `screens must be non-empty, such as screens: ['login', 'main']`);
    }
    const seen = new Set<string>();
    const entries: ResolvedScreen[] = [];
    raw.forEach((item, i) => {
      const where =
        (typeof item === 'string' && locate(text, `'${item}'`)) ||
        (typeof item === 'string' && locate(text, `"${item}"`)) ||
        at;
      if (typeof item !== 'string' || !SCREEN_ID_RE.test(item)) {
        fail(
          where,
          `screens[${i}]: ${JSON.stringify(item)} is not a valid screen id (must match ^[a-z0-9][a-z0-9_-]*$)`,
        );
      }
      if (seen.has(item)) {
        fail(where, `screens[${i}]: "${item}" is listed twice`);
      }
      seen.add(item);
      entries.push({ name: item, default: i === 0 });
    });
    return {
      names: entries.map((e) => e.name),
      defaultScreen: entries[0].name,
      entries,
      allHaveEntries: false,
    };
  }

  if (raw === null || typeof raw !== 'object') {
    fail(
      at,
      `screens must be a non-empty array of screen names or an object mapping screen names to { entry?, default? }, not ${JSON.stringify(raw)}`,
    );
  }

  const keys = Object.keys(raw as Record<string, unknown>);
  if (!keys.length) {
    fail(at, `screens must declare at least one screen, such as screens: { login: { default: true }, main: {} }`);
  }

  const entries: ResolvedScreen[] = [];
  let explicitDefault: string | undefined;

  for (const name of keys) {
    const where = locate(text, name) || at;
    if (!SCREEN_ID_RE.test(name)) {
      fail(where, `screens.${name}: "${name}" is not a valid screen id (must match ^[a-z0-9][a-z0-9_-]*$)`);
    }
    const val = (raw as Record<string, unknown>)[name];
    if (val === null || typeof val !== 'object' || Array.isArray(val)) {
      fail(where, `screens.${name} must be an object { entry?, default? }, not ${JSON.stringify(val)}`);
    }
    const obj = val as Record<string, unknown>;
    const allowed = ['entry', 'default', 'bake'];
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) {
        fail(locate(text, k) || where, `unknown key screens.${name}.${k}; allowed: ${allowed.join(', ')}`);
      }
    }
    if (obj.default !== undefined && typeof obj.default !== 'boolean') {
      fail(locate(text, 'default') || where, `screens.${name}.default must be a boolean`);
    }
    if (obj.bake !== undefined && typeof obj.bake !== 'boolean') {
      fail(locate(text, 'bake') || where, `screens.${name}.bake must be a boolean`);
    }
    if (obj.default === true) {
      if (explicitDefault !== undefined) {
        fail(
          where,
          `screens.${name}.default: at most one screen may set default: true ("${explicitDefault}" is already marked default)`,
        );
      }
      explicitDefault = name;
    }
    let entry: string | undefined;
    let entryAbs: string | undefined;
    if (obj.entry !== undefined) {
      const abs = resolveContainedRelativePath(
        obj.entry,
        `screens.${name}.entry`,
        rootDir,
        where,
        fail,
        SCREEN_ENTRY_EXT_RE,
        'a relative component file (.tsx, .tsrx, .jsx, .js, .mjs, .ts)',
      );
      if (!lstatSync(abs).isFile()) {
        fail(where, `screens.${name}.entry: "${obj.entry}" must be a file, not a directory`);
      }
      entryAbs = abs;
      entry = relative(realpathSync(rootDir), abs).replaceAll('\\', '/');
    }
    entries.push({
      name,
      ...(entry ? { entry, entryAbs } : {}),
      default: obj.default === true,
      ...(obj.bake === false ? { bake: false } : {}),
    });
  }

  const defaultScreen = explicitDefault ?? entries[0].name;
  for (const e of entries) {
    e.default = e.name === defaultScreen;
  }

  return {
    names: entries.map((e) => e.name),
    defaultScreen,
    entries,
    allHaveEntries: entries.every((e) => Boolean(e.entry)),
  };
}

/** `bake`: a boolean (default true). */
function validateBake(bake: unknown, text: string, fail: (where: string, what: string) => never) {
  if (bake === undefined || typeof bake === 'boolean') return;
  fail(
    locate(text, 'bake'),
    `bake must be true or false (false: this app's first screen is not baked), not ${JSON.stringify(bake)}`,
  );
}

/** `prefetch`: a boolean (default true) or `{ enabled?, tokenRefresh? }`. */
function validatePrefetch(
  raw: unknown,
  text: string,
  fail: (where: string, what: string) => never,
): { enabled: boolean; tokenRefresh?: import('../src/config.ts').BakePrefetchTokenRefreshConfig } {
  if (raw === undefined) return { enabled: true };
  if (typeof raw === 'boolean') return { enabled: raw };
  const at = locate(text, 'prefetch');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(at, `prefetch must be true, false, or { enabled?, tokenRefresh? }, not ${JSON.stringify(raw)}`);
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== 'enabled' && key !== 'tokenRefresh') {
      fail(
        locate(text, key) || at,
        `unknown prefetch option ${JSON.stringify(key)} (expected enabled or tokenRefresh)`,
      );
    }
  }
  const enabled = obj.enabled === undefined ? true : obj.enabled;
  if (typeof enabled !== 'boolean') {
    fail(locate(text, 'enabled') || at, `prefetch.enabled must be true or false, not ${JSON.stringify(enabled)}`);
  }
  if (obj.tokenRefresh === undefined) return { enabled };
  const trAt = locate(text, 'tokenRefresh') || at;
  if (obj.tokenRefresh === null || typeof obj.tokenRefresh !== 'object' || Array.isArray(obj.tokenRefresh)) {
    fail(trAt, 'prefetch.tokenRefresh must be an object with url and mappings');
  }
  const tr = obj.tokenRefresh as Record<string, unknown>;
  for (const key of Object.keys(tr)) {
    if (!['url', 'method', 'headers', 'body', 'require', 'when', 'onFailure', 'mappings'].includes(key)) {
      fail(locate(text, key) || trAt, `unknown prefetch.tokenRefresh option ${JSON.stringify(key)}`);
    }
  }
  if (typeof tr.url !== 'string' || !tr.url.trim() || /[\r\n\0]/.test(tr.url)) {
    fail(locate(text, 'url') || trAt, 'prefetch.tokenRefresh.url must be a non-empty static https:// URL');
  }
  const trUrl = tr.url.trim();
  const sep = trUrl.indexOf('://');
  const originEnd = sep >= 0 ? trUrl.slice(sep + 3).search(/[/?#]/) : -1;
  const originPart =
    sep >= 0 ? (originEnd < 0 ? trUrl.slice(sep + 3) : trUrl.slice(sep + 3, sep + 3 + originEnd)) : trUrl;
  if (trUrl.startsWith('${') || (sep >= 0 && trUrl.slice(0, sep).includes('${')) || originPart.includes('${')) {
    fail(locate(text, 'url') || trAt, 'prefetch.tokenRefresh.url must have a static origin (no ${...} in scheme/host)');
  }
  if (!trUrl.startsWith('/')) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trUrl);
    } catch {
      fail(locate(text, 'url') || trAt, `prefetch.tokenRefresh.url is not a valid URL: ${JSON.stringify(trUrl)}`);
    }
    if (
      (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      fail(
        locate(text, 'url') || trAt,
        'prefetch.tokenRefresh.url must be an https:// (or loopback http://) URL without userinfo',
      );
    }
    const loop = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '10.0.2.2']);
    if (parsedUrl.protocol === 'http:' && !loop.has(parsedUrl.hostname.toLowerCase())) {
      fail(locate(text, 'url') || trAt, 'prefetch.tokenRefresh.url must use https:// for non-loopback hosts');
    }
  }
  const method = tr.method === undefined ? 'POST' : tr.method;
  if (method !== 'GET' && method !== 'POST') {
    fail(
      locate(text, 'method') || trAt,
      `prefetch.tokenRefresh.method must be 'GET' or 'POST', not ${JSON.stringify(method)}`,
    );
  }
  const when = tr.when === undefined ? 'on401' : tr.when;
  if (when !== 'on401' && when !== 'always') {
    fail(
      locate(text, 'when') || trAt,
      `prefetch.tokenRefresh.when must be 'on401' or 'always', not ${JSON.stringify(when)}`,
    );
  }
  const onFailure = tr.onFailure === undefined ? 'useStoredHeaders' : tr.onFailure;
  if (onFailure !== 'useStoredHeaders' && onFailure !== 'skip') {
    fail(
      locate(text, 'onFailure') || trAt,
      `prefetch.tokenRefresh.onFailure must be 'useStoredHeaders' or 'skip', not ${JSON.stringify(onFailure)}`,
    );
  }
  let headers: Record<string, string> | undefined;
  if (tr.headers !== undefined) {
    if (!tr.headers || typeof tr.headers !== 'object' || Array.isArray(tr.headers)) {
      fail(locate(text, 'headers') || trAt, 'prefetch.tokenRefresh.headers must be a string map');
    }
    headers = {};
    for (const [k, v] of Object.entries(tr.headers as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9-]+$/.test(k) || typeof v !== 'string' || /[\r\n\0]/.test(v)) {
        fail(
          locate(text, k) || trAt,
          `prefetch.tokenRefresh.headers[${JSON.stringify(k)}] must be a valid header string`,
        );
      }
      headers[k] = v;
    }
  }
  let body: string | undefined;
  if (tr.body !== undefined) {
    if (typeof tr.body !== 'string' || tr.body.includes('\0') || Buffer.byteLength(tr.body, 'utf8') > 65536) {
      fail(
        locate(text, 'body') || trAt,
        'prefetch.tokenRefresh.body must be a UTF-8 string <= 64 KiB without NUL bytes',
      );
    }
    if (method !== 'POST' && tr.body.length > 0) {
      fail(locate(text, 'body') || trAt, 'prefetch.tokenRefresh.body is only allowed when method is POST');
    }
    if (tr.body.length > 0) body = tr.body;
  }
  let require: string[] | undefined;
  if (tr.require !== undefined) {
    if (!Array.isArray(tr.require) || tr.require.some((r) => typeof r !== 'string' || !r.includes(':'))) {
      fail(locate(text, 'require') || trAt, 'prefetch.tokenRefresh.require must be an array of "<kind>:<key>" strings');
    }
    require = tr.require as string[];
  }
  if (!Array.isArray(tr.mappings) || tr.mappings.length === 0 || tr.mappings.length > 4) {
    fail(
      locate(text, 'mappings') || trAt,
      'prefetch.tokenRefresh.mappings must be a non-empty array of at most 4 mappings',
    );
  }
  const mappings: import('../src/config.ts').BakePrefetchTokenRefreshMapping[] = [];
  for (let i = 0; i < tr.mappings.length; i++) {
    const item = tr.mappings[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}] must be an object`);
    }
    if (typeof item.header !== 'string' || !/^[A-Za-z0-9-]+$/.test(item.header.trim())) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].header must be a valid HTTP header name`);
    }
    if (typeof item.jsonPath !== 'string' || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(item.jsonPath.trim())) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].jsonPath must be a dot-separated JSON key path`);
    }
    if (
      item.valueTemplate !== undefined &&
      (typeof item.valueTemplate !== 'string' || !item.valueTemplate.trim() || /[\r\n\0]/.test(item.valueTemplate))
    ) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].valueTemplate must be a non-empty single-line string`);
    }
    if (
      item.storageKey !== undefined &&
      (typeof item.storageKey !== 'string' || !item.storageKey.trim() || /[\r\n\0]/.test(item.storageKey))
    ) {
      fail(trAt, `prefetch.tokenRefresh.mappings[${i}].storageKey must be a non-empty string`);
    }
    mappings.push({
      header: item.header.trim(),
      jsonPath: item.jsonPath.trim(),
      ...(typeof item.valueTemplate === 'string' ? { valueTemplate: item.valueTemplate } : {}),
      ...(typeof item.storageKey === 'string' ? { storageKey: item.storageKey.trim() } : {}),
    });
  }
  return {
    enabled,
    tokenRefresh: {
      url: trUrl,
      method,
      ...(headers ? { headers } : {}),
      ...(body ? { body } : {}),
      ...(require ? { require } : {}),
      when,
      onFailure,
      mappings,
    },
  };
}

/**
 * `resumable`: `true` (the default) shows the baked frame and evaluates the app right after it,
 * `'interaction'` waits for the first input, `false` evaluates the app at once.
 */
function validateResumable(
  resumable: unknown,
  text: string,
  fail: (where: string, what: string) => never,
): { enabled: boolean; wake: ResumableWake } {
  if (resumable === false) return { enabled: false, wake: 'frame' };
  if (resumable === true) return { enabled: true, wake: 'frame' };
  if (resumable === 'interaction') return { enabled: true, wake: 'interaction' };
  fail(
    locate(text, 'resumable'),
    `resumable must be true (start right after the baked frame), 'interaction' (start on the first input) or false (start at once), not ${JSON.stringify(resumable)}`,
  );
}

/** `android`: an object with `minSdk`, an integer from ANDROID_MIN_SDK to ANDROID_MAX_SDK. Returns the minSdk and whether it was set explicitly. */
function validateAndroid(
  android: unknown,
  text: string,
  fail: (where: string, what: string) => never,
): { minSdk: number; explicit: boolean } {
  if (android === undefined) return { minSdk: ANDROID_MIN_SDK, explicit: false };
  const at = locate(text, 'android');
  if (android === null || typeof android !== 'object' || Array.isArray(android))
    fail(at, `android must be an object, such as android: { minSdk: 31 }, not ${JSON.stringify(android)}`);
  const a = android as Record<string, unknown>;
  for (const key of Object.keys(a)) {
    if (key !== 'minSdk') fail(locate(text, key), `unknown key "android.${key}"; android has: minSdk`);
  }
  if (a.minSdk === undefined) return { minSdk: ANDROID_MIN_SDK, explicit: false };
  const sdk = a.minSdk;
  if (typeof sdk !== 'number' || !Number.isInteger(sdk) || sdk < ANDROID_MIN_SDK || sdk > ANDROID_MAX_SDK)
    fail(
      locate(text, 'minSdk') || at,
      `android.minSdk must be an API level from ${ANDROID_MIN_SDK} (the BakeNative host's minimum) to ${ANDROID_MAX_SDK}, not ${JSON.stringify(sdk)}`,
    );
  return { minSdk: sdk as number, explicit: true };
}

/** Validate with Octane's own resolver before passing the policy to its Vite plugin. */
async function validateCompiler(compiler: BakeConfig['compiler'], file: string): Promise<CompilerOptions | undefined> {
  if (compiler === undefined) return undefined;
  try {
    const adapter = createRequire(file).resolve('@bake-native/octane/compiler');
    const { resolveOctaneConfig } = await import(pathToFileURL(adapter).href);
    const {
      compiler: { strong, strongDependencies },
    } = resolveOctaneConfig({ compiler });
    for (const key of Object.keys(compiler)) {
      if (key !== 'strong' && key !== 'strongDependencies')
        throw new Error(`compiler.${key} is unsupported by bake; use compiler.strong or compiler.strongDependencies`);
    }
    return { strong, strongDependencies };
  } catch (cause) {
    throw new ConfigError(`${display(file)}: ${(cause as Error).message}`, { cause });
  }
}

/** The app's bake.config.* at `root` (only there), validated; null when it has none. */
export async function loadBakeConfig(
  root: string,
  options?: { command?: 'dev' | 'build' },
): Promise<LoadedConfig | null> {
  const command = options?.command ?? 'build';
  const dir = resolve(root);
  const present = CONFIG_FILES.filter((f) => existsSync(join(dir, f)));
  if (present.length > 1)
    throw new ConfigError(
      `two config files, ${present.map((f) => display(join(dir, f))).join(' and ')}: keep one (bake reads only one)`,
    );
  let loaded;
  try {
    loaded = await loadConfig<unknown>({
      cwd: dir,
      // unconfig stops before `stopAt`: the parent keeps the search at the root itself.
      stopAt: dirname(dir) === dir ? undefined : dirname(dir),
      merge: false,
      sources: [
        {
          files: CONFIG_NAMES,
          extensions: [...CONFIG_EXTENSIONS],
          // A missing default export is an error (unconfig skips a file whose parser returns nothing).
          parser: async (file: string) => (await importConfig(file)) ?? { [Symbol.for('bake.missing')]: true },
        },
      ],
    });
  } catch (e) {
    if (e instanceof ConfigError) throw e;
    const file = CONFIG_FILES.map((f) => join(dir, f)).find((f) => existsSync(f)) ?? join(dir, 'bake.config.ts');
    throw new ConfigError(`${display(file)}: cannot load it: ${(e as Error).message}`, { cause: e });
  }
  const file = loaded.sources[0];
  if (!file) return null;
  const value = loaded.config as Record<symbol, unknown> | undefined;
  if (value && typeof value === 'object' && value[Symbol.for('bake.missing')])
    throw new ConfigError(`${display(file)}: no default export; write export default defineConfig({ targets: [...] })`);
  // Run BakePlugin.config() hooks before schema validation so plugins can contribute declarative settings.
  let rawConfig: unknown = loaded.config;
  if (rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)) {
    const rawObj = rawConfig as Record<string, unknown>;
    if (Array.isArray(rawObj.plugins) && rawObj.plugins.length > 0) {
      let prePlugins: BakePlugin[];
      try {
        prePlugins = resolvePlugins(rawObj.plugins as BakePluginOption[]);
      } catch (e) {
        throw new ConfigError(`${display(file)}: plugins: ${(e as Error).message}`, { cause: e });
      }
      const { plugins: rawPlugins, ...rest } = rawObj;
      let draft: Record<string, unknown> = { ...rest };
      for (const plugin of prePlugins) {
        if (typeof plugin.apply === 'string' && plugin.apply !== command) continue;
        if (typeof plugin.config !== 'function') continue;
        try {
          const patch = await plugin.config(draft as Omit<BakeConfig, 'plugins'>, { root: dir, command });
          if (patch && typeof patch === 'object') {
            draft = { ...draft, ...(patch as Record<string, unknown>) };
          }
        } catch (e) {
          throw new ConfigError(`${display(file)}: plugin "${plugin.name}" config() failed: ${(e as Error).message}`, {
            cause: e,
          });
        }
      }
      rawConfig = { ...draft, plugins: rawPlugins };
    }
  }
  const {
    config,
    targets,
    desktopPackages,
    iosTarget,
    androidTarget,
    permissions,
    androidMinSdk,
    screens,
    prefetchConfig,
    resumable,
    direct,
    css,
    fontSettings,
    notices,
    sourcemap,
    devtools,
    plugins: allPlugins,
    app,
  } = validateConfig(rawConfig, file);
  const plugins = resolvePlugins(allPlugins, { command, targets });
  if (plugins.length > 0) {
    const logger: BakePluginLogger = {
      debug: () => {},
      info: (msg) => console.log(msg),
      warn: (msg) => console.warn(msg),
      error: (msg) => console.error(msg),
    };
    const { plugins: _ignoredPlugins, ...resolvedBase } = config;
    const frozenConfig = Object.freeze({ ...resolvedBase });
    const ctx = {
      root: dir,
      command,
      targets: [...targets] as readonly BakeTarget[],
      runtimeVersion: COMPAT.runtime.version,
      logger,
    };
    for (const plugin of plugins) {
      if (typeof plugin.configResolved !== 'function') continue;
      try {
        await plugin.configResolved(frozenConfig, ctx);
      } catch (e) {
        throw new ConfigError(
          `${display(file)}: plugin "${plugin.name}" configResolved() failed: ${(e as Error).message}`,
          { cause: e },
        );
      }
    }
  }
  const compiler = await validateCompiler(config.compiler, file);
  if (!basename(file).startsWith('bake.config.'))
    console.error(`${display(file)}: rename to ${basename(file).replace(/^(?:octane|oct)\./, 'bake.')}`); // bake-legacy-name
  // Directories in registries are relative to the app.
  const local = (v: string) => (/^(https?|file):\/\//.test(v) ? v : resolve(dir, v));
  const registries = Object.fromEntries(
    Object.entries(config.registries ?? {}).map(([k, v]) => [
      k,
      typeof v === 'string' ? local(v) : { ...v, url: local(v.url) },
    ]),
  );
  return {
    file,
    name: basename(file),
    targets,
    desktopPackages,
    iosTarget,
    androidTarget,
    permissions,
    androidMinSdk,
    locales: config.locales ?? [],
    screens,
    bake: config.bake ?? true,
    prefetch: prefetchConfig.enabled,
    ...(prefetchConfig.tokenRefresh ? { prefetchTokenRefresh: prefetchConfig.tokenRefresh } : {}),
    resumable,
    registries,
    direct,
    css,
    fontSettings,
    notices,
    sourcemap,
    devtools,
    plugins,
    config,
    compiler,
    app,
  };
}

/**
 * The targets a command runs on: `--target` when given (each must be declared by the config, if
 * there is one), else the config's targets (`fromConfig` narrows them per command), else
 * `fallback`, the command's default without a config (unchanged from before bake.config.ts).
 */
export function resolveTargets<T extends string>(
  requested: T[] | undefined,
  config: LoadedConfig | null,
  fallback: T[],
  fromConfig: (declared: BakeTarget[]) => T[] = (declared) => declared as T[],
): T[] {
  if (requested) {
    if (config) {
      const missing = requested.filter((t) => !(config.targets as string[]).includes(t));
      if (missing.length)
        throw new ConfigError(
          `this app does not target ${missing.join(', ')}; add ${missing.length === 1 ? 'it' : 'them'} to targets in ${config.name} (declared: ${config.targets.join(', ')})`,
        );
    }
    return requested;
  }
  return config ? fromConfig(config.targets) : fallback;
}
