# @bake-native/bundler-vite

## 0.12.1

No changes in this release.

## 0.12.0

### Minor Changes

- f64e6ff: Support the `"bake-native"` `package.json` `exports` condition on native targets (iOS, Android, macOS, Windows, native Web Workers, and incremental native HMR) and add `"customConditions": ["bake-native"]` to `@bake-native/core/tsconfig.native.json`, while keeping standard web resolution on web builds and web prefetch probes.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.1

### Patch Changes

- 738aed6: Fix `bake dev -t web` failing on its first build in Tailwind apps. Tailwind reports every file it scans (`ios/`, `android/`, `native/`, Markdown) as a dependency of the stylesheet, and the dev server loaded each one as a page module. It now loads only the modules the page imports. Those files still trigger a CSS hot update when they change.

## 0.8.0

### Patch Changes

- d2ef979: Extract the Vite bundler adapter (`@bake-native/bundler-vite`) out of `bake-native` into its own modular workspace package so web, native, worker, and dev server bundling live behind a dedicated bundler dependency ready for future bundler adapters.
