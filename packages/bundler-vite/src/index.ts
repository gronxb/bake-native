export { mergeViteConfig, resolvePublicDir, validateViteConfig } from './config.ts';
export { createWebDevServerConfig, createWebDevSession, normalizeDevModuleUrl } from './dev-server.ts';
export {
  buildNativeBundle,
  createNativeBuildConfig,
  CHECKED_CSS,
  DEV_ENTRY,
  DEV_REFRESH,
  devAppSources,
  NATIVE_EXPORT_CONDITION,
  NATIVE_MAIN_FIELDS,
  NATIVE_RESOLVE_CONDITIONS,
  nativeResolveConfig,
  normalizeBuildOutputs,
  OCTANE_PURE_FUNCTIONS,
  resolveConditionsForTarget,
  VENDOR_CHUNK_PATTERN,
} from './native-build.ts';
export { browserFileOf, nativePackageFiles, type PlainFileNotice } from './plugins/package-files.ts';
export { createFindingLedger } from './plugins/finding-ledger.ts';
export { createImportLedger } from './plugins/import-ledger.ts';
export {
  matchTsconfigPath,
  parseTsconfigPathRules,
  stripJsonc,
  tsconfigPathsPlugin,
} from './plugins/tsconfig-paths.ts';
export { createViteTools, loadReactRefreshWrapper, vitePostcss } from './runtime.ts';
export { checkRnCompatImports, rnCompatPlugin } from './rn-compat-plugin.ts';
export {
  MANAGED_VITE_BUILD_KEYS,
  type BakeViteOptions,
  type BundlerAssetOutput,
  type BundlerChunkOutput,
  type BundlerOutput,
  type DevModuleWalkResult,
  type FindingCollector,
  type FindingLedger,
  type HotSendStats,
  type ImportLedger,
  type ManagedViteBuildKey,
  type NativeBuildParams,
  type PostcssModule,
  type TsconfigPathRule,
  type ViteBundlerTools,
  type WebBuildParams,
  type WebDevServerParams,
  type WebDevServerSession,
  type WorkerBuildParams,
} from './types.ts';
export { buildWebBundle, createWebBuildConfig } from './web-build.ts';
export { buildWorkerBundle, createWorkerBuildConfig } from './worker-build.ts';
