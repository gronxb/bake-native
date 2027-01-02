import { dirname } from 'node:path';
import { resolvePermissions, type ResolvedPermissions } from '@bake-native/codegen';
import { defineConfig, type BakeConfig, type BakeTarget } from '../../src/config.js';
import type { ResumableWake } from '../../src/native-chunks.ts';
import { appEntries, type NoticeComponent } from '../../src/notices.ts';
import { type BakePlugin, type BakePluginOption, resolvePlugins } from '../../src/plugin.ts';
import { viewportFitError } from '../../src/viewport-fit.ts';
import { validateViteConfig } from '../../src/vite-config.ts';
import { configFonts } from '../fonts.js';
import { standaloneApp } from '../standalone-app.js';
import { validateWindowsProductName } from './desktop-packaging.ts';
import {
  validateAllowEmptyFirstScreen,
  validateBake,
  validateCss,
  validateDevtools,
  validateDirect,
  validateIntl,
  validateLocales,
  validateRegistries,
  validateResumable,
  validateSourcemap,
} from './features.ts';
import { validateAndroid, validatePermissionsConfig } from './mobile-permissions.ts';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import { validatePrefetch } from './prefetch.ts';
import { validateScreens } from './screens.ts';
import { displayPath, locate } from './source.ts';
import { validateTargets } from './targets.ts';
import {
  ConfigError,
  type DesktopTargetPackages,
  IOS_MIN_OS_VERSION,
  type LoadedConfig,
  type ResolvedAndroidTarget,
  type ResolvedDevtoolsConfig,
  type ResolvedIosTarget,
  type ResolvedPrefetchConfig,
  type ResolvedScreens,
} from './types.ts';

/** The keys bake.config.ts has, for messages. */
const KEYS =
  'renderer, reactNativeCompat, vite, targets, app, viewportFit, android, permissions, registries, direct, locales, intl, screens, bake, allowEmptyFirstScreen, prefetch, resumable, compiler, fonts, css, notices, sourcemap, devtools, plugins';

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'renderer',
  'reactNativeCompat',
  'vite',
  'targets',
  'app',
  'viewportFit',
  'android',
  'permissions',
  'registries',
  'direct',
  'locales',
  'intl',
  'screens',
  'bake',
  'allowEmptyFirstScreen',
  'prefetch',
  'resumable',
  'compiler',
  'fonts',
  'css',
  'notices',
  'sourcemap',
  'devtools',
  'plugins',
]);

const OCTANE_APP_KEYS: Record<string, true> = {
  adapter: true,
  build: true,
  data: true,
  middlewares: true,
  platform: true,
  rootBoundary: true,
  router: true,
  server: true,
};

/** Keys of package.json "bakenative" that are not read from bake.config.ts yet (docs/design/bake-config.md). */
const PACKAGE_JSON_KEYS: Record<string, string> = {
  strictAot: '"bakenative": { "strictAot" }',
  package: '"bakenative": { "package": { ... } }',
};

export interface ValidatedConfigResult {
  config: BakeConfig;
  targets: BakeTarget[];
  desktopPackages: DesktopTargetPackages;
  iosTarget?: ResolvedIosTarget;
  androidTarget?: ResolvedAndroidTarget;
  permissions: ResolvedPermissions;
  androidMinSdk: number;
  screens?: ResolvedScreens;
  prefetchConfig: ResolvedPrefetchConfig;
  resumable: { enabled: boolean; wake: ResumableWake };
  direct: { on: boolean; exclude: string[] };
  css: LoadedConfig['css'];
  fontSettings: LoadedConfig['fontSettings'];
  notices: NoticeComponent[];
  sourcemap: boolean;
  devtools?: ResolvedDevtoolsConfig;
  plugins: readonly BakePlugin[];
  app?: ReturnType<typeof standaloneApp>;
}

export interface ValidateConfigOptions {
  fs?: ConfigFs;
  cwd?: string;
}

/** Checks the default export of a config file; throws a ConfigError naming the place on the first problem. */
export function validateConfig(value: unknown, file: string, options?: ValidateConfigOptions): ValidatedConfigResult {
  const fs = options?.fs ?? defaultConfigFs;
  const name = displayPath(file, options?.cwd ?? fs.cwd?.());
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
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
    if (ALLOWED_TOP_LEVEL_KEYS.has(key)) continue;
    const where = locate(text, key);
    if (Object.hasOwn(PACKAGE_JSON_KEYS, key))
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
  if (config.reactNativeCompat !== undefined && typeof config.reactNativeCompat !== 'boolean')
    fail(
      locate(text, 'reactNativeCompat'),
      `reactNativeCompat must be a boolean, received ${JSON.stringify(config.reactNativeCompat)}`,
    );
  if (config.renderer === 'react' && config.compiler !== undefined)
    fail(
      locate(text, 'compiler'),
      'compiler configures the Octane compiler. Remove compiler when using the React renderer.',
    );
  const fitError = viewportFitError(config.viewportFit);
  if (fitError) fail(locate(text, 'viewportFit'), fitError);
  const rootDir = dirname(file);
  const {
    targets: declared,
    desktopPackages,
    iosTarget: rawIosResolved,
    androidTarget: rawAndroidResolved,
    iosConfig,
    androidConfig,
  } = validateTargets(config.targets, rootDir, text, fail, fs);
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
  validateIntl(config.intl, config.locales, text, fail);
  const screens = validateScreens(config.screens, rootDir, text, fail, fs);
  validateBake(config.bake, text, fail);
  validateAllowEmptyFirstScreen(config.allowEmptyFirstScreen, text, fail);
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
    typeof desktopPackages.mac?.microphoneUsageDescription === 'string' ||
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
  const setting = sharedPermissions?.microphone;
  const microphone = typeof setting === 'object' ? setting.usage : setting;
  if (app && declared.includes('mac') && typeof microphone === 'string' && microphone.trim()) {
    const mac = (desktopPackages.mac ??= {
      minimumSystemVersion: '14.0',
      minimumSystemVersionExplicit: false,
      resources: [],
    });
    mac.microphoneUsageDescription ??= microphone.trim();
  }
  return {
    config: defineConfig(config as BakeConfig),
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
