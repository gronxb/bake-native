export { styleCss } from './ast-utils.ts';
export { componentDeclarations, deadBranches, liveReferences } from './dead-branches.ts';
export { allowed, refineLine } from './escape-hatch.ts';
export { dialogWarnings, usesCustomProperties, usesVisibility } from './globals-rules.ts';
export {
  ELEMENT_API_MEMBERS,
  globalAllowed,
  globalIssues,
  globalUsage,
  POPOVER_MEMBERS,
  runtimeGlobals,
  usesElementApi,
  usesPageElements,
  usesPopover,
  usesViewRef,
  VIEW_REF_MEMBERS,
} from './globals.ts';
export { HEADER_ICONS, headerIconIssues } from './header-icons.ts';
export { constNumber, LIST_RULES, listIssues } from './list.ts';
export { markupIssues, rootPropParams } from './markup.ts';
export { nativeGlobalsDts } from './native-globals-dts.ts';
export { checkImageSourceSyntax, checkSafeAreaEdgesSyntax } from './octane-primitives.ts';
export { freeReferences, patternNames, type FreeReference } from './scope.ts';
export { decodeMappings, lineStartsOf, originalPosition, type DecodedSegment } from './source-maps.ts';
export {
  checkElement,
  importLine,
  moduleIssue,
  SUPPORT,
  svgCssIssues,
  SYSTEM_MODULES,
  VIEW_ELEMENTS,
} from './support.ts';
export { hostEmitIssues, swiftUiIssues, swiftUiTargetMessage, uiIssues } from './ui-issues.ts';
