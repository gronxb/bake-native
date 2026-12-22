export { resolveOctaneConfig } from '@octanejs/app-core/config';
export { octaneViewFiles, octaneViewFiles as viewFiles } from './native-view-codegen.ts';
export { intrinsicComponent } from './primitive-aliases.ts';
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

/** What `bake build` tells an Octane app whose baked first screen is empty (first-screen-empty). */
export const firstFramePolicy = {
  emptyFrameGuide:
    'Render visible text outside SVG, a painted foreground, or a filled or stroked SVG shape on the initial screen or in an @pending branch. Bundled and remote images decode asynchronously.',
};
