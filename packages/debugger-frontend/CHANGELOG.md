# @bake-native/debugger-frontend

## 0.2.1

### Patch Changes

- d378bb7: `@bake-native/debugger-frontend` no longer contains Lighthouse and React DevTools, which no BakeNative page uses, and its notices list the third-party code that is in it. The notices of `@bake-native/react`, `create-bake-app`, the Android runtime and the desktop hosts name the copied sources and icons that were missing. For code under MPL-2.0, the notices say where its source is.

## 0.2.0

### Minor Changes

- 15ce4e6: Serve the real Chromium DevTools frontend (`js_app.html`) over HTTP via the zero-dependency `@bake-native/debugger-frontend` package with full 5-panel CDP support (Console, Sources, Network, Memory, Performance), introduce the vendor-neutral `BakePlugin` interface in `bake.config.ts`, extract Rozenite support into the optional zero-dependency `@bake-native/plugin-rozenite` package (`pluginRozenite()`), harden native CDP/bridge/tar security boundaries, and add the `bake cdp` CLI for full JSON inspection of live app state by coding agents.
