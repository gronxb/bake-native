// @bake-native/compiler: static analysis, fail-closed checks, CSS lowering, resumable QRL extraction, and Intl compilation.
export { htmlSourceIssues } from './fail-closed/support.ts';
export { parseSync } from '@tsrx/oxc/parser';

export {
  appModuleNames,
  BATCH_CONTRACT,
  batchRequires,
  bundleRequires,
  check,
  checkUses,
  CORE_MODULES,
  cssProperties,
  defaultRuntimeRange,
  FIRST_PARTY_MODULES,
  fnv1a64,
  frameworkBundleVersions,
  memberLine,
  memberSignatures,
  missingNativeModules,
  missingNativeModulesMessage,
  parseVersion,
  releaseCheck,
  REQUIRES_FORMAT,
  RUNTIME_MODULES,
  RUNTIME_PROVIDES,
  satisfies,
} from './bundle-compat.ts';

export { hostMembers, joinMembers, MEMBERS_0_13_0, newMembers, type ModuleMembers, type UnclearMember } from './host-members.ts';

export { canvasDependencies, guardCanvasOperations } from './canvas-dependencies.ts';

export { mixColors, parseColor, serializeColor, type Color } from './css/color.ts';
export { checkStylesheets, LOWERED_CSS, type OutsideCss } from './css/check.ts';
export {
  mayRegisterStylesheet,
  runtimeStylesheetMessage,
  SESSION_FUNCTION,
  STYLESHEET_FUNCTIONS,
  stylesheetLinks,
  type StylesheetLinks,
  type ValueOrigin,
} from './css/runtime-stylesheet.ts';
export type { BundledSheet } from './css/sheet-origin.ts';
export { settleBaselineLayer, usesCascadeLayers, withBaselineFirst } from './css/layers.ts';
export { lowerCss, type CssLintFinding, type LowerCssOptions } from './css/lower.ts';
export { BASELINE_LAYER, markSource, mayNeedLowering, SOURCE_MARK, withoutSourceMarks } from './css/utils.ts';

export {
  directReport,
  directSites,
  formatDirectReport,
  hostElementTest,
  type DirectReportResult,
  type DirectSite,
} from './direct-report.ts';

export {
  allowed,
  alwaysExits,
  annotateVendorFindings,
  apiEventListenerIssues,
  builtinViewIssues,
  customViewUses,
  checkElement,
  checkImageSourceSyntax,
  checkSafeAreaEdgesSyntax,
  componentDeclarations,
  conditionGuards,
  constNumber,
  deadBranches,
  decodeMappings,
  dialogWarnings,
  ELEMENT_API_MEMBERS,
  elementRefIssues,
  FAIL_CLOSED_CATEGORIES,
  FAIL_CLOSED_RULES,
  fetchAndBodyIssues,
  findImportChain,
  formatCodeFrame,
  formatDiagnosticSummary,
  formatImportChain,
  formatRuleCatalog,
  formatRuleExplanation,
  formDataArgIssues,
  freeReferences,
  globalAllowed,
  globalIssues,
  globalMemberIssues,
  globalUsage,
  HEADER_ICONS,
  headerIconIssues,
  hostEmitIssues,
  importLine,
  isNullishNode,
  alternatives,
  type AlternativesOptions,
  bindings,
  type CallRules,
  componentStyleMessage,
  referencedStyles,
  inlineStyleIssues,
  isNodeBuiltin,
  type InlineStyleFinding,
  isVendorPath,
  lineStartsOf,
  LIST_RULES,
  listIssues,
  liveReferences,
  lookupFailClosedRule,
  markupIssues,
  moduleIssue,
  nativeGlobalsDts,
  NODE_BUILTINS,
  nodeBuiltinIssue,
  originalPosition,
  packageNameFromPath,
  patternNames,
  propName,
  REACT_DOM_EXPORTS,
  REACT_DOM_UNSUPPORTED_SUBPATHS,
  reactDomImportIssues,
  reactDomSubpathIssue,
  unresolvedImportIssues,
  refineLine,
  rootPropParams,
  runDiagnosticPipeline,
  runtimeGlobals,
  scanBundleCapabilities,
  staticPropName,
  styleCss,
  targetSides,
  SUPPORT,
  svgCssIssues,
  MENU_WITH_LABEL,
  swiftUiIssues,
  swiftClassMessage,
  swiftUiTargetMessage,
  SYSTEM_MODULES,
  regexpFlagIssues,
  timerStringIssues,
  uiIssues,
  usesCustomProperties,
  usesElementApi,
  usesViewRef,
  usesVisibility,
  VIEW_ELEMENTS,
  VIEW_REF_MEMBERS,
  VISITOR_KEYS,
  type DecodedSegment,
  type DiagnosticPipelineResult,
  type FailClosedCategory,
  type FailClosedDiagnostic,
  type FailClosedRuleSpec,
  type FreeReference,
  type GuardSets,
  type RawFailClosedFinding,
  type SuppressedDiagnostic,
} from './fail-closed/index.ts';
export {
  classifyRnImport,
  RN_TIER1_EXPORTS,
  type RnImportDecision,
  UNSUPPORTED_RN_PACKAGES,
} from './fail-closed/rn-compat.ts';

export { download, intlSdk, member, npmArchive } from './formatjs/assets.ts';
export {
  formatjsEnabled,
  heldIntl,
  INTL_EXTENSIONS,
  intlBootstrap,
  intlPlan,
  intlSources,
  iosIntlArchive,
  isExtension,
  localeCandidates,
  mergeIntlPlans,
  sdkVersion,
  version,
  type IntlLink,
  type IntlPlan,
} from './formatjs/plan.ts';
export { intlInstaller, packKinds } from './formatjs/registration.ts';
export { webPackages, type WebIntlCatalog } from './formatjs/web-assets.ts';
export { webIntl } from './formatjs/web.ts';

export {
  hasInteractiveNode,
  hasWheelNode,
  INTERACTIVE_HANDLERS,
  interactionWakeError,
  interactionWheelWarning,
  type InteractionBakedNode,
} from './interaction-wake.ts';

export { HERMES_INTL, HERMES_TARGETS, INTL_INSTEAD, intlMessage, intlUses } from './intl.ts';

export {
  pageListIssues,
  type ListLayoutFinding,
  type ListLayoutNode,
  type PageListPreview,
  type PostcssLoader,
} from './list-layout.ts';

export { matchBakedBindings, type ResumableBakedNode, type ResumablePlanNode } from './resumable/bindings.ts';
export {
  buildMultiScreenResumableQrlBundle,
  buildResumableQrlBootShell,
  type MultiScreenQrlBundle,
} from './resumable/boot-shell.ts';
export { chunkManifest } from './resumable/chunk-manifest.ts';
export {
  extractOctaneResumablePlan,
  extractRouteChunkMap,
  type QrlScreenChunk,
  type ResumableQrlPlan,
} from './resumable/extract.ts';

export {
  SWIFT_UI_INSTEAD,
  SWIFT_UI_MODULES,
  SWIFT_UI_PROPS_LATER,
  SWIFT_UI_TARGETS,
  UI_COMPONENTS,
  UI_EXPORTS,
  UI_LATER,
  UI_PROPS_LATER,
  UI_ROOT,
  UI_SCOPE,
  UI_SWIFT_STYLE_KEYS,
  type UiComponentSpec,
} from './ui-scope.ts';
export { authoringError, authoringIssue, checkPrimitiveSelectors } from './fail-closed/authoring.ts';
export { pressableStyleDisplayWarnings, type PressableDisplayWarning } from './fail-closed/pressable-display.ts';
