// bake.config.{ts,mts,cts,js,mjs}: the app's configuration file, found and read with unconfig at
// the app root (--root) only, never in a parent directory: an app without one behaves exactly as
// before the file existed. CLI only: the library entry (src/config.ts) has defineConfig and the
// types, never this loader.
//
// TypeScript is loaded by Node itself (type stripping: erasable syntax only, types come in with
// `import type`); no TS loader ships with bake. On a Node without type stripping on by default
// (22.14 to 22.17, or --no-experimental-strip-types) the file is stripped with
// module.stripTypeScriptTypes into a temporary sibling file that is imported and deleted.

export {
  ANDROID_MAX_SDK,
  ANDROID_MIN_SDK,
  CONFIG_EXTENSIONS,
  CONFIG_FILES,
  ConfigError,
  DEFAULT_CONFIG_TARGETS,
  IOS_MIN_OS_VERSION,
  TARGETS,
  type DesktopTargetPackages,
  type LoadedConfig,
  type ResolvedAndroidTarget,
  type ResolvedDevtoolsConfig,
  type ResolvedDmgInstaller,
  type ResolvedIosTarget,
  type ResolvedMacPackage,
  type ResolvedNsisInstaller,
  type ResolvedResource,
  type ResolvedScreen,
  type ResolvedScreens,
  type ResolvedWindowsPackage,
} from './config/types.ts';

export {
  configBuildFields,
  resolveStyleArg,
  resolveTargets,
  strictAotFlag,
  targetList,
  viewportParser,
} from './config/cli-args.ts';

export { validateConfig } from './config/validate.ts';
export { loadBakeConfig } from './config/loader.ts';
