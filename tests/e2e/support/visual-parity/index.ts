export {
  formatParityFailure,
  resolveParityArtifactDir,
  type ParityReport,
  type ParityThresholds,
  type ParityTile,
} from './artifacts.ts';
export { ChromiumParityPool, REPO_ROOT } from './chromium-pool.ts';
export { buildReferenceCss, type ReferenceCssOptions } from './fonts.ts';
export {
  ANDROID_DENSITY_BUCKETS,
  inferIosLayoutScale,
  resolveDesktopGeometry,
  resolveMobileGeometry,
  snapAndroidDensity,
  type CssMask,
  type MobileGeometryInput,
  type NativePlatform,
  type RectPx,
  type ResolvedGeometry,
  type Size,
} from './geometry.ts';
export { cropPng, detectColorScheme, downsamplePng } from './png-ops.ts';
export {
  evaluateTextAa,
  textAaBoundsFor,
  type Rgba,
  type TextAaBounds,
  type TextAaResult,
  type TextBox,
  type TextNodeResult,
} from './text-aa.ts';
export {
  checkVisualParity,
  DEFAULT_PARITY_THRESHOLDS,
  parityTest,
  type ScaleProbe,
  type VisualParityScreen,
} from './runner.ts';
