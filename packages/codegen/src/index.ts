// Consolidated public surface for @bake-native/codegen.

// Diff & three-way merge
export {
  diffLines,
  diffStat,
  hasConflictMarkers,
  lcsPairs,
  merge3,
  splitLines,
  unifiedDiff,
  type DiffEdit,
  type MergeLabels,
  type UnifiedDiffOptions,
} from './merge.ts';

// Permissions
export {
  BAKE_PERMISSIONS,
  BAKE_PERMISSION_NAMES,
  checkHostInfoPlist,
  isBakePermissionName,
  missingPermissions,
  renderAndroidPermissionsManifest,
  renderIosInfoPlistFragment,
  resolvePermissions,
  type BakeAndroidFeature,
  type BakeAndroidPermissionsTarget,
  type BakeIosInfoPlistValue,
  type BakeIosPermissionsTarget,
  type BakePermissionName,
  type BakePermissionSpec,
  type BakePermissionValue,
  type BakePermissionsConfig,
  type BakeTarget,
  type ResolvedAndroidFeature,
  type ResolvedPermissions,
} from './permissions.ts';

export {
  desktopPermissionKey,
  type BakeDesktopPermissionsTarget,
  type BakeDesktopTarget,
  type ResolvedDesktopPermissions,
} from './desktop-permissions.ts';

// Native schema -> TypeScript declarations
export { mergeNativeSchemas, nativeDeclarations, type NativeSchema, type NativeView } from './declarations.ts';

// Implementation conformance checks
export { implementationIssues, stripComments } from './impl-check.ts';

// Module specs: parsing, schema, Swift/Kotlin/Rust/Web codegen & emission
export {
  ModuleSpecError,
  readDoc,
  snake,
  specImportProblem,
  upperCamel,
  type ModuleDoc,
  type ModuleSpec,
  type ModuleSpecEnum,
  type ModuleSpecField,
  type ModuleSpecMember,
  type ModuleSpecParam,
  type ModuleSpecRecord,
  type ModuleSpecType,
  type ModuleSpecUnion,
  type ModuleSpecUnionCase,
  type SpecFs,
} from './specs/types.ts';
export { parseModuleSpec } from './specs/parse.ts';
export { dtsMembers, moduleSchema, specsSchema, tsType } from './specs/schema.ts';
export { swiftBakeNativeImports, swiftSpec } from './specs/swift.ts';
export { kotlinSpec } from './specs/kotlin.ts';
export { rustFieldType, rustId, rustSpec, rustTrait } from './specs/rust.ts';
export { webSpec } from './specs/web.ts';
export { appModuleFiles, appModuleSpecs, calledSpecs, generateSpecs, specFiles, specSnake } from './specs/emit.ts';

// Native view specs: parsing, TS <-> JSON conversion, client & native codegen, catalog
export {
  RESERVED_PROPS,
  VIEW_SPEC_FORMAT,
  ViewSpecError,
  eventType,
  kebab,
  typeText,
  viewLines,
  viewMarker,
  type ViewCatalogEntry,
  type ViewCatalogOptions,
  type ViewClientOptions,
  type ViewCommand,
  type ViewCommandParam,
  type ViewDeclaredType,
  type ViewEnumType,
  type ViewEvent,
  type ViewFilesOptions,
  type ViewIssue,
  type ViewMarker,
  type ViewProp,
  type ViewRecordField,
  type ViewRecordType,
  type ViewScalarKind,
  type ViewScalarType,
  type ViewSize,
  type ViewSpec,
  type ViewType,
  type ViewValueType,
} from './views/types.ts';
export { parseViewSpec } from './views/parse.ts';
export { isViewSpecFile, parseViewSpecTs, readViewSpec, viewSpecJson, viewSpecTs } from './views/ts-spec.ts';
export { viewClientParts, viewDeclarations } from './views/client.ts';
export { usedViews, viewCatalog, viewFiles, viewIssues, viewRequires } from './views/emit.ts';

// Native dependencies
export {
  DEPS_RULE,
  NativeDepsError,
  declaredPaths,
  depsFile,
  packageIdentity,
  unitPath,
  type AndroidJniLibs,
  type AndroidMaven,
  type AppleBinaryTarget,
  type ApplePackage,
  type MergedAndroidDeps,
  type MergedAppleDeps,
  type MergedWindowsDeps,
  type NativeDepFinding,
  type NativeDepLibrary,
  type NativeDepLocation,
  type NativeDeps,
  type WindowsCrate,
} from './deps/types.ts';
export { readNativeDeps } from './deps/parse.ts';
export { mergeNativeDeps, nativeDepComponents, nativeDepLibraries, packageDepIssues, unpinnedPackages } from './deps/merge.ts';

// Native linking & greenfield host generation
export {
  ANDROID_MIN_SDK,
  APPLE_RUNTIME_DIR,
  CARGO_PATCHES,
  FAMILY,
  type AppModuleSource,
  type AppModuleUnit,
  type RegistrationOptions,
  type RegistrationView,
} from './link/types.ts';
export { ANDROID_ABI_NAMES, ANDROID_ABIS, parseAndroidAbis } from './link/android-abis.ts';
export { appCustomViewUnits, appUnits, appViewUnit, installedViews, targetFiles, targetNativeDeps } from './link/units.ts';
export {
  appModuleSources,
  bundleAppModules,
  bundleModules,
  bundleViews,
  checkoutRelative,
  registrationFiles,
  writeRegistration,
} from './link/register.ts';
export { appFolderProblem } from './link/app-directories.ts';
export { desktopPluginFiles } from './link/desktop-plugin.ts';
export { desktopPluginMacFiles } from './link/desktop-plugin-mac.ts';
export { desktopPluginWindowsFiles } from './link/desktop-plugin-windows.ts';
export { greenfieldHost, greenfieldModuleFiles } from './link/greenfield-modules.ts';
export { greenfieldDesktopFiles } from './link/greenfield-desktop.ts';
export { greenfieldDesktopViewFiles } from './link/greenfield-desktop-views.ts';
export { greenfieldMacFiles } from './link/greenfield-mac.ts';
export { greenfieldWindowsFiles } from './link/greenfield-windows.ts';

// Registry & bake add/diff/status/upgrade/remove
export {
  ALL_TARGETS,
  LOCK_FILE,
  LOCK_FORMAT,
  MODULES_DIR,
  NATIVE_TARGETS,
  OFFICIAL,
  OFFICIAL_URL,
  REGISTRY_FORMAT,
  normalize,
  sha256,
  type AppModule,
  type ClassifiedFile,
  type LockEntry,
  type ModuleFile,
  type ModuleFileRole,
  type ModuleMeta,
  type ModulesLock,
  type OpenRegistryEntry,
  type OpenedRegistry,
  type RegistryIndex,
  type RegistryIndexFile,
  type RegistryIndexModule,
  type RegistryIndexVersion,
  type RegistryItem,
  type RegistryItemFile,
  type RegistryKind,
  type RegistryLocation,
} from './registry/types.ts';
export { classify, desktopViewDefinition, filesFor, platformsOf, specName } from './registry/files.ts';
export { compareVersions, parseVersion, satisfies } from './registry/versions.ts';
export { expandHeaders, openRegistry, parseIndex, parseRequest, registryBase, registryLocation } from './registry/remote.ts';
export { appModules, appViewModules, emptyLock, lockEntry, moduleDir, readLock, verifyModules, writeLock } from './registry/lock.ts';
export { buildRegistry, itemText, moduleItem, readModuleMeta } from './registry/build.ts';
export {
  diffModules,
  moduleStatus,
  statusModules,
  versionLabel,
  type DiffChange,
  type DiffModuleResult,
  type DiffModulesContext,
  type ModuleStatus,
  type RegistryContext,
} from './registry/status-diff.ts';
export {
  addModules,
  removeModule,
  upgradeModules,
  type AddModuleResult,
  type AddModulesContext,
  type RemoveModuleContext,
  type UpgradeModuleResult,
  type UpgradeModulesContext,
} from './registry/operations.ts';
