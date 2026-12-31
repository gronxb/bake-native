// The compile-time flags that `bake build` puts into a native bundle, for whatever loads host-runtime.js without
// that build: tests, the globals audit, the conformance run and docs/design/view-ref/probe.mjs. The definition is
// `nativeDefines` in packages/cli/src/build-bundle.ts, which plain Node cannot load, so the names are here once and
// packages/cli/test/build-flags.test.ts compares the two.

/** On when the app uses the feature. */
export const CAPABILITY_FLAGS = [
  '__BAKE_CANVAS__',
  '__BAKE_DIALOGS__',
  '__BAKE_ELEMENT_API__',
  '__BAKE_MATCH_MEDIA__',
  '__BAKE_MEDIA__',
  '__BAKE_VIEW_REF__',
  '__BAKE_VISIBILITY__',
  '__BAKE_WEB_CRYPTO__',
  '__BAKE_WEB_FETCH__',
  '__BAKE_WEB_SOCKET__',
] as const;

/** Every flag that is true or false. `__BAKE_DEV__` is not here: without it a test gets the checks of `bake dev`,
 *  so a test that wants a release bundle sets it to false. */
export const BUILD_FLAGS = [
  ...CAPABILITY_FLAGS,
  '__BAKE_DIRECT__',
  '__BAKE_FRAME_EXCLUDED__',
  '__BAKE_HOST_TEMPLATES__',
  '__BAKE_PHASE_TIMINGS__',
] as const;

export type BuildFlag = (typeof BUILD_FLAGS)[number];

/** Every flag with its value: false, but for those in `on`. */
export const buildFlags = (on: readonly BuildFlag[] = []) =>
  Object.fromEntries(BUILD_FLAGS.map((flag) => [flag, on.includes(flag)])) as Record<BuildFlag, boolean>;

/** The same as a bundler's `define`. */
export const buildFlagDefines = (on: readonly BuildFlag[] = []) =>
  Object.fromEntries(BUILD_FLAGS.map((flag) => [flag, String(on.includes(flag))])) as Record<BuildFlag, string>;
