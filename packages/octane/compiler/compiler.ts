export { resolveOctaneConfig } from '@octanejs/app-core/config';
export { octaneViewFiles, octaneViewFiles as viewFiles } from './native-view-codegen.ts';
export { intrinsicComponent } from './primitive-aliases.ts';
export { signalStyles } from './signal-styles.ts';
export { lowerViews, passThroughViews } from './lower-views.ts';
export {
  RULES,
  checkProject,
  checkSource,
  formatReport,
  jsonReport,
  resolveStrictAot,
  strictAotConfig,
  strictOptOut,
} from './aot-check.ts';
