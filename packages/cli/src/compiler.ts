// Host capabilities shared by authoring adapters. This entry is loaded by build tools only.
export {
  alternatives,
  bindings,
  checkElement,
  authoringIssue,
  checkImageSourceSyntax,
  checkSafeAreaEdgesSyntax,
  constNumber,
  decodeMappings,
  elementRefIssues,
  inlineStyleIssues,
  lineStartsOf,
  parseSync,
  patternNames,
  pressableStyleDisplayWarnings,
  propName,
  REACT_DOM_UNSUPPORTED_SUBPATHS,
  reactDomImportIssues,
  reactDomSubpathIssue,
  styleCss,
  targetSides,
  SUPPORT,
  UI_COMPONENTS,
  UI_SWIFT_STYLE_KEYS,
  VIEW_ELEMENTS,
} from '@bake-native/compiler';
export type { AlternativesOptions, CallRules } from '@bake-native/compiler';
export { viewClientParts, viewDeclarations } from '@bake-native/codegen';
