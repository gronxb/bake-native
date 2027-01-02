# @bake-native/bundler-vite

## 0.17.0

No changes in this release.

## 0.16.0

### Patch Changes

- 65a196c: Build and development servers now resolve path aliases inherited from local TypeScript configuration files relative to the file that declares them.

## 0.15.0

No changes in this release.

## 0.14.0

### Minor Changes

- f69358a: **Breaking change.** Native targets no longer take the file that an npm package has for browsers. iOS, Android, macOS and Windows have no page, so a file that calls `document` failed there.
  
  - **Which file a native target takes:** the package's file for `bake-native`, then its file for `react-native` if that runs without React Native, then the default file. It is one choice for the whole package. The web takes the same files as before.
  - **What you see:** when a package has a file for browsers and your app gets the default one, the build prints one line with both names.
  - **What to do:** a default file that needs Node.js now fails the build, for example `node-fetch` 2 or `ws` 8. Call the global `fetch()` or `WebSocket` in your own code. If a library imports the package, point its name at a file of your app that passes on the global one, with an alias in `bake.config.ts`:
  
  ```ts
  vite: { resolve: { alias: { 'node-fetch': fileURLToPath(new URL('./src/node-fetch.cjs', import.meta.url)) } } },
  ```
  
  The guide "Vite" shows that file.
  
  A package that passes on a name from a Node.js module (`export { randomFillSync as default } from 'node:crypto'`) now gets the same message as one that imports it. Before, the build stopped with a missing export.

### Patch Changes

- 49f1101: `bake dev` keeps the page of the web target when you add a file, also when the same save imports it. Before, every new or deleted file compiled the whole app again and reloaded the page, which lost the state of the screen. Now only the modules that the file changes are compiled: those with an import that leads to another file, those with an `import.meta.glob` pattern that matches other files, and the stylesheets.
  
  A change to `paths` in `tsconfig.json` now reaches the running web target. Before, it needed a restart.
- f5fc4db: Web: a production build registers the web side of an app's native modules before any code of the app runs. In an app that loads parts of itself with `import()`, the bundler could move a screen into a file that ran earlier, and the page stayed empty with "native.<Name> is not available on web". An app with web modules now has one more JavaScript file, `web-modules-<hash>.js`.
- fc6b4a7: On Windows, changing a source file scanned by PostCSS now refreshes the stylesheet in the browser. The dev server uses Vite's forward-slash paths when it looks up and invalidates modules.

## 0.13.0

### Minor Changes

- 4571b1c: **Breaking change.** Choose which content moves when the keyboard opens.
  
  ```diff
  - import { Keyboard, TextInput, View } from '@bake-native/react';
  - Keyboard.setAvoidanceMode('auto');
  - export const Composer = () => <View><TextInput /></View>;
  + import { KeyboardStickyView, TextInput } from '@bake-native/react';
  + export const Composer = () => (
  +   <KeyboardStickyView><TextInput /></KeyboardStickyView>
  + );
  ```
  
  Remove `KeyboardAvoidanceMode` imports and all setter calls, including manual mode. BakeNative leaves unwrapped pages, modals and sheets in place.
  Use the same components from `@bake-native/octane` in Octane. Wrap short forms in `KeyboardAvoidingView` or use `KeyboardAwareScrollView` for longer forms. Reserve 44 px with `bottomOffset` when adding `KeyboardToolbar`.
  
  Existing Android activities should set `android:windowSoftInputMode="adjustNothing"` to prevent window resizing or panning.
- f14528d: **Breaking change.** `View` and `Text` no longer have React Native's layout defaults. They now follow CSS: `flex-shrink` is 1 instead of 0, `min-width` is `auto` instead of 0, and `position` is `static` instead of `relative`. `View` also has `min-height: auto` instead of 0 and `align-content: normal` instead of `flex-start`. To keep the old layout, set these where you need them:
  
  ```tsx
  <View style={{ flexShrink: 0, minWidth: 0, minHeight: 0, position: 'relative', alignContent: 'flex-start' }} />
  ```
  
  An absolutely positioned child needs `position: 'relative'` on the parent it is placed in.
  
  Native builds now also refuse `display: inline` and `list-item`, `mask`, `vertical-align`, `user-select`, `list-style`, `border-collapse` and `caption-side`. Use flex or grid containers, or put web-only rules in `@supports not (-bake-native: true)`.
  
  Adopt the zero-hop `NativeHostConfig` host reconciler architecture, shared `bake-services` (`TextMeasureCache`, `PrefetchStore`, `TimerScheduler`), and the RN/Lynx-sized W3C CSS subset with strict W3C/WHATWG semantics: align `<View>`/`<view>` across native and web onto the three W3C UA declarations (`display: flex`, `flex-direction: column`, `box-sizing: border-box`) plus CSS initial values; add RN Tier 1 primitives (`SectionList`, `StatusBar`, `Appearance`, `useColorScheme`, and zero-re-render GPU `Animated` via `ViewRef`); add fail-closed `classifyRnImport` compiler and Vite bundler checks; fix four `style.js` cache/validation bugs; and remove legacy document HTML layout modules (`table`, `fieldset`, `inline_ifc`, `strut`, `list_marker`, `pseudo`, `picker`, `offset_metrics`).

### Patch Changes

- f82a20f: The build checks every stylesheet that ends up in the app, not only the files the app imports from JavaScript. CSS that native targets cannot draw is now an error when it comes in through an `@import` (a file, a package, nested, with a layer or a media query), `composes … from`, a `.scss` or `.pcss` file, or a PostCSS plugin. The error names the file and line the rule is written on. `bake check`, the web build and the CSS reload of `bake dev` report the same.
  
  An app that calls `registerUniversalStyles` (`@bake-native/octane/renderer`), `sendStyles` (`@bake-native/core/host-runtime`) or `addStylesheet` now gets the error `css-runtime-stylesheet` on native targets. These functions are internal, and the build cannot check CSS that is added while the app runs. Import the stylesheet (`import './styles.css'`) or write a component `<style>`.
- d36ca89: Publish shared React JSX under the `bake-react` export condition with a `bakeNative.intrinsics` range. BakeNative checks the range and supplies the app's primitives on web and native. Libraries with a renderer peer can also use lowercase tags.
- b08e964: `bake dev -t web` shows an Octane app whose packages lie outside the app folder: linked, or in a shared `node_modules` of a workspace. The server no longer loads files that the Octane compiler only watches, so it needs no access to more folders.
- f48c58d: `bake build -t web` now copies the app's `public/` folder, which `bake dev` already served. The app's own `vite.publicDir` is used in its place, and a public file with the name of an output file, such as `index.html`, stops the build. `bake dev` also serves public files added while it runs.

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
