# @bake-native/compiler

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
- cd2391e: **Breaking change.** Native builds refuse the HTML `popover` and `popovertarget` attributes, `<dialog>`, `showPopover()`, `showModal()` and `CloseWatcher`. Keep the open state in your app and use `Modal` or `Overlay` from `@bake-native/react` or `@bake-native/octane`.
  
  ```diff
  - <dialog ref={dialog}>…</dialog>
  - dialog.current.showModal();
  + <Modal visible={open} onRequestClose={() => setOpen(false)}>…</Modal>
  + setOpen(true);
  ```
  
  Use `backdropColor` for the scrim. For a panel that is not a `Modal`, handle Back with `BackHandler`. A visible `Modal` locks background scrolling.
- e360be3: **Breaking change.** Native builds refuse HTML tags such as `<div>`, `<span>`, `<button>`, `<img>`, `<table>` and `<video>`, which 0.12.0 accepted. Web builds refuse them in shared code too; `*.web.*` files keep them. Use the primitives: `<div>` becomes `<View>` or `<view>`, text goes in `<Text>` or `<text>`, and `<button onClick>` becomes `<Pressable onPress>`. The error names the replacement for each tag.
  
  Show suggested BakeNative primitives and examples for unsupported HTML tags in shared web and native code. Run `bake migrate-primitives --root <path>` to preview conversions and find cases that need manual changes. Add `--write` to apply the conversions.
- f14528d: **Breaking change.** `View` and `Text` no longer have React Native's layout defaults. They now follow CSS: `flex-shrink` is 1 instead of 0, `min-width` is `auto` instead of 0, and `position` is `static` instead of `relative`. `View` also has `min-height: auto` instead of 0 and `align-content: normal` instead of `flex-start`. To keep the old layout, set these where you need them:
  
  ```tsx
  <View style={{ flexShrink: 0, minWidth: 0, minHeight: 0, position: 'relative', alignContent: 'flex-start' }} />
  ```
  
  An absolutely positioned child needs `position: 'relative'` on the parent it is placed in.
  
  Native builds now also refuse `display: inline` and `list-item`, `mask`, `vertical-align`, `user-select`, `list-style`, `border-collapse` and `caption-side`. Use flex or grid containers, or put web-only rules in `@supports not (-bake-native: true)`.
  
  Adopt the zero-hop `NativeHostConfig` host reconciler architecture, shared `bake-services` (`TextMeasureCache`, `PrefetchStore`, `TimerScheduler`), and the RN/Lynx-sized W3C CSS subset with strict W3C/WHATWG semantics: align `<View>`/`<view>` across native and web onto the three W3C UA declarations (`display: flex`, `flex-direction: column`, `box-sizing: border-box`) plus CSS initial values; add RN Tier 1 primitives (`SectionList`, `StatusBar`, `Appearance`, `useColorScheme`, and zero-re-render GPU `Animated` via `ViewRef`); add fail-closed `classifyRnImport` compiler and Vite bundler checks; fix four `style.js` cache/validation bugs; and remove legacy document HTML layout modules (`table`, `fieldset`, `inline_ifc`, `strut`, `list_marker`, `pseudo`, `picker`, `offset_metrics`).
- 3dcfed0: **Breaking change.** Native document listeners now support only `visibilitychange`. Replace document `pointerdown` listeners for dismissal with `onPressOutside` on a blocking Modal or Overlay. Use `onRequestClose` for Back or Escape and update `visible` to close the layer.
- 291fc15: Octane apps: `bake build` and `bake check` now follow a style object to its properties. `style={styles.a}`, `style={{ ...base }}`, `StyleSheet.create` entries and a computed key with a constant name are checked like a style written on the element, so a property native targets do not support fails the build at the line that sets it. Such an app built before and lost the property on native.
  
  In React and Octane, both values of a choice such as `on ? 'solid' : 'dashed'` are checked.
  
  The build no longer checks the side of a style choice that another platform runs: `Platform.OS === 'web' ? { userSelect: 'none' } : {}`, the same with `import.meta.env.BAKE_TARGET`, and a constant made from either. React apps refused such a style before.
  
  When a style object sets the same name twice, directly or through a later spread, the build checks the last value, which is the one the app uses. React apps checked the first one before.
  
  A style property set to `undefined` or `null` sets nothing, so the build no longer refuses it.
- 2f1c968: **Breaking change.** Every style rule of an app now wins over the default styles of the primitives (`View`, `Text`, `Pressable`, `TextInput`, `Image`), also a rule in a cascade layer (`@layer`). It is so on web and native, with React and Octane. Before, a layered rule could lose, for example Tailwind's `p-4` on a `Pressable`.
  
  An app whose stylesheet has no `@layer` does not change. In an app with layers, a rule that had no effect before can now apply, for example a reset like `* { padding: 0 }` in `@layer base`. Remove such a rule if you do not want it.
- 87994da: **Breaking change.** `<text>` and `<tspan>` inside an `<svg>`, which 0.12.0 drew, are refused.
  
  Text inside an SVG in your app code now stops the build with a clear error on every platform, instead of being drawn differently or not at all. Place `Text` over the SVG for labels. SVG text elements that plain JavaScript creates at run time are an error on native in development. A release build leaves them out, draws the rest and writes one console error per tag. In development, an SVG loaded at run time that contains text gives one warning.
- e1f87b9: **Breaking change.** An app that uses `WebView` or `CameraView` for macOS or Windows no longer builds, because the desktop hosts have neither. Put the use behind an `import.meta.env.BAKE_TARGET` branch and offer something else there, such as `Linking.openURL` or a text input, or implement the view for that desktop target in your app.
  
  The build also refuses two native views with the same name or type number on every target, and names both files: rename one of them. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. Register each view before the app loads the bundle. Registering the factory is enough. In a starter app, rebuild the app. The build warns when `resumable: 'interaction'` meets `onWheel` on a baked screen: set `resumable: true` in `bake.config.ts` if the wheel must work first. A node with more than 65,535 styles on a baked screen stops the build: give it fewer.
- 5db3ba9: `bake check` and `bake build` refuse the regular expression flag `v` on native targets, in the app and in its packages. Hermes does not have the flag: such an app built without an error and then stopped with a SyntaxError. A test for the flag in a `try` block with a `catch` still builds.
- d345b29: **Breaking change.** Native builds no longer emulate `document.documentElement` or `document.body` and now fail closed on literal and dynamic reads or writes (and throw a `TypeError` on dynamic native access instead of silently dropping writes). Several native roots can share one app, so a global `html`/`body` element has no clear owner. Web builds and `*.web.*` files continue to use the real DOM.
  
  Put theme classes or CSS custom properties on your app's top `<View>` (React) or `<view>` (Octane), and use the `Appearance` API for light and dark mode.
  
  Before:
  
  ```tsx
  import { useEffect, useState } from 'react';
  import { Pressable, Text, View } from '@bake-native/react';
  
  export function App() {
    const [dark, setDark] = useState(false);
  
    useEffect(() => {
      document.documentElement.classList.toggle('dark', dark);
    }, [dark]);
  
    return (
      <View className="app">
        <Pressable onPress={() => setDark((value) => !value)}>
          <Text>Toggle theme</Text>
        </Pressable>
      </View>
    );
  }
  ```
  
  After:
  
  ```tsx
  import { useState } from 'react';
  import { Appearance, Pressable, Text, View, useColorScheme } from '@bake-native/react';
  
  export function App() {
    const systemScheme = useColorScheme();
    const [override, setOverride] = useState<'light' | 'dark' | null>(null);
    const dark = (override ?? systemScheme) === 'dark';
  
    function toggleTheme() {
      const next = dark ? 'light' : 'dark';
      setOverride(next);
      Appearance.setColorScheme(next);
    }
  
    return (
      <View className={dark ? 'app dark' : 'app'}>
        <Pressable onPress={toggleTheme}>
          <Text>Toggle theme</Text>
        </Pressable>
      </View>
    );
  }
  ```
  
  `createPortal` on native targets no longer accepts `document.body` as a container; omit the container (`createPortal(children)`) or render `<Overlay>` / `<Modal>` instead.
- 44d0fab: **Breaking change.** Native builds now reject `visualViewport`. Use `useKeyboardState()` to read the keyboard height, `KeyboardController` to manage focus, and `KeyboardAvoidingView` or `KeyboardAwareScrollView` to move content. Web builds keep the browser's `window.visualViewport`.
  
  Native TypeScript definitions no longer expose CSSOM geometry measurements on element handles. Use `onLayout` for layout measurements. For a position in the window, use `ref.measureInWindow(callback)` on a `View`, `Text` or `Pressable`.
- 577e803: Add `ref.measureInWindow(callback)` returning `(x, y, width, height)` in OS window CSS pixels (including scroll offsets and transforms, aligned with `<Modal>`) on `View`, `Text`, and `Pressable` refs across `@bake-native/react` and `@bake-native/octane`.

### Patch Changes

- 18bc62e: Remove element and document listeners registered with an `AbortSignal` when the signal is aborted. Listeners registered independently remain active.
- f82a20f: The build checks every stylesheet that ends up in the app, not only the files the app imports from JavaScript. CSS that native targets cannot draw is now an error when it comes in through an `@import` (a file, a package, nested, with a layer or a media query), `composes … from`, a `.scss` or `.pcss` file, or a PostCSS plugin. The error names the file and line the rule is written on. `bake check`, the web build and the CSS reload of `bake dev` report the same.
  
  An app that calls `registerUniversalStyles` (`@bake-native/octane/renderer`), `sendStyles` (`@bake-native/core/host-runtime`) or `addStylesheet` now gets the error `css-runtime-stylesheet` on native targets. These functions are internal, and the build cannot check CSS that is added while the app runs. Import the stylesheet (`import './styles.css'`) or write a component `<style>`.
- a008b83: Report unsupported members on primitive refs and event targets during native builds. View refs expose transform, opacity and window measurement methods. Event targets retain the native element APIs.
- 18bc62e: Report unresolved dynamic imports in native app and worker bundles before Hermes compilation. The diagnostic points to the original source when a source map is available.
- c71cbc3: Apply `css.webOnly` to plain stylesheets and retain supported alternatives in `:is()` and `:where()`. Drop affected negations so filtering cannot broaden a match.
- 7d4d90f: Preserve native `@layer`, `@property`, `oklch`/`oklab`/`lab`/`lch`, and `color-mix()` in the CSS compiler instead of rewriting layers with `:not(#_...)` specificity hacks or static color lowering; align runtime inline CSS custom property validation with native CSS Color 4/5 support; enforce CSS Transforms Level 1 whole-list invalidation for CSS transform strings in `composeBakeTransformMatrix`; and wire Grid `justify-items` in native layout.
- 18bc62e: Reserve `setTransform` and `setOpacity` for `ViewRef`. Native checks now flag both methods on ordinary element refs and event targets.
- eb2862a: Unify build-time inline style validation and native Signal runtime style encoding behind a single source of truth backed by `bake-css`:
  
  - **Now works inline on native**: All `bake-css`-supported CSS properties and multi-token fallbacks that do not fit a single direct numeric/enum `STYLE_KEY` entry now route cleanly through the inline CSS text path (`border`, `borderTop`/`Right`/`Bottom`/`Left`, `boxShadow`, `isolation`, `transformOrigin`, `backdropFilter`, `textShadow`, `outline`/`outlineStyle`, `justifyItems`, `rotate`, CSS Grid inline properties such as `gridTemplateColumns`/`placeItems`, multi-value `gap`/`borderRadius`/`borderWidth`/`overflow`, `aspectRatio: '16 / 9'`, `maxWidth`/`maxHeight: 'none'`, `fit-content`/`vmin`/`vmax`, CSS Color 4 functions like `oklch(...)`, CSS-wide keywords, `Transform` builder instances in release/signal builds, the 5 missing CSS named colors, and ordered/repeated transforms).
  - **Visible behavior change for mixed inline styles on native**: Mixed inline styles in the same shorthand/longhand family — such as `{ padding: 16, paddingTop: 'env(safe-area-inset-top)' }` (or `calc()` / `var()`), `{ borderWidth: 3, border: '1px solid red' }`, `{ rowGap: 4, gap: '8px 16px' }`, and `{ backgroundColor: 'red', background: 'linear-gradient(...)' }` — now follow CSS author declaration order on native instead of letting the numeric/direct property override the later CSS declaration. Unrelated numeric families remain on the O(1) numeric fast path.
  - **Now fails closed at build time and in development**: Unknown or misspelled inline style properties (`backgroudColor`), unsupported CSS properties (`userSelect`, `float`), CSS container queries (`containerType`, `containerName`, `container` — use `@media` for viewport breakpoints or `onLayout` for the size of one element), non-finite numbers (`NaN`, `Infinity`), and values rejected by `bake-css` (`border: 'banana'`, `boxShadow: 'banana'`, `gridTemplateColumns: '1fr 1ff'`, `textDecorationLine: 'wavy'`) fail native builds and throw in dev runtime (via `bake-css-lint` statically / during first-screen bake and `__bn.lintInlineStyle` dynamically in dev, with no duplicate JS CSS-value allowlist). In production builds, dev diagnostics and the property table are stripped (`0` extra dev bytes in Hermes `.hbc`) and an invalid dynamic declaration is ignored individually without crashing.
  - **Bug fixes**: Fixed `grad` angle parsing (`100grad` = `90deg`), non-finite dimension guards, lenient `textDecoration` parsing, and native `KeyboardToolbar` / `Modal` inline styles.
- 8e4cca8: A build that cannot download a FormatJS package now says why. A package that is not on npm is named with its version, the `Intl` APIs that need it and what to do; a network failure and a server error have their own messages.
- fe00f70: Stop the build when a package uses a BakeNative tag such as `<text>` without the renderer in its `peerDependencies`. The error names the file, the package and the missing peer on every target. On the web such a tag showed nothing.
- 18bc62e: Report unsupported native element and owner document members used through JSX event targets during `bake check`.
- 89d5d2d: Match browser layout for grid alignment, mixed inline and block content, line breaks, and vertically aligned icons. Native inline styles now respect currentColor, unitless line heights, and logical spacing. Native views also honor text masks, gradient background sizing, and the paint and tap order of positioned elements over text.
- 390b080: Use lowercase primitives in Octane, including `pressable` and `svg`. Shared code rejects unsupported tags and primitive CSS type selectors. Both renderers export Slider, Svg and WebView from the root.
- 2156fd4: Preserve scoped layout defaults, explicit image dimensions and inline line breaks when migrating HTML to primitives. Octane pickers and sliders support native browser controls with `appearance="native"`.
- 8a3f6c3: Refuse writing `scrollTop` or `scrollLeft` on an event's element in a native build, in React and Octane. The error names `scrollTo`, which scrolls on every target.
- f82a20f: `bake build --json` now reports the rule id, file, line and column when it refuses an element or an input type, as it does for other errors.
- 60e8a8a: `Slider` in `@bake-native/react` / `@bake-native/react/ui` and `@bake-native/octane` / `@bake-native/octane/ui` now accepts and forwards `style`, `class`, and `className` across web and native targets without clobbering internal `.bake-ui-slider` / `.bake-ui-range` classes or track/thumb styles, and default slider rules stay at zero specificity so author widths cleanly override the 160px default.
- 87994da: Accept SVG shapes in `@for`, `@if`, `@switch`, `@try`, conditional expressions and component children inside an `<svg>` in Octane. The build refused them as shapes outside an `<svg>`. Their CSS is now checked like that of any other shape, so a property inline SVG does not draw, such as `transform`, is reported there too.
- 8f07c74: **Breaking change for Octane.** `onChange` on `TextInput` now runs on every edit, not only on commit.
  
  TextInput now calls both `onChangeText(text)` and `onChange(event)` on each edit in React and Octane, matching React Native and controlled React fields. Read `event.target.value` for the full text. Octane apps that used `onChange` for commits should use `onSubmitEditing` for Return or `onBlur` for focus loss.
  
  Octane consistently treats shared `<input>` as TextInput. Shared builds now suggest the appropriate control for unsupported HTML input types such as checkbox and range.
- 52e0fd3: Native builds accept packages such as `dayjs` whose wrapper reads `self` only where `globalThis` or CommonJS is missing. A `self` that a native target would really read is still an error. `global`, Node's name for the global object, is `globalThis` for packages in a native build: `lodash` works. In app code `global` is an error that names `globalThis`, because a browser does not have it; `typeof global` stays allowed.
- 67ff857: Accept a number such as `aspectRatio: 2` in a style object. The build read it as `2px` and refused it on native targets. In Octane the same is fixed for `scale`, `tabSize`, `gridArea`, `gridRow` and `gridColumn` with their start and end forms.
- 1d9de8a: Name the replacement when an app reads geometry or scroll offsets from a View ref: `measureInWindow`, `onLayout`, `onScroll`, or `scrollTo` on a `ScrollView` ref.
- 8f4a0c5: Warn at build time and in web development mode when `<Pressable>` uses a non-flex/non-grid `display` value (such as `block` or `inline-block`), which HTML `<button>` vertically centers on web, and recommend `display: flex` (or `inline-flex`) with explicit `alignItems` and `justifyContent` for label alignment.
- Updated dependencies [18bc62e]
- Updated dependencies [a8f25be]
- Updated dependencies [55a7192]
- Updated dependencies [55a7192]
- Updated dependencies [f82a20f]
- Updated dependencies [ddb8ead]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [8a3f6c3]
- Updated dependencies [52e0fd3]
- Updated dependencies [6788003]
- Updated dependencies [55a7192]
- Updated dependencies [87994da]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [4b15d25]
- Updated dependencies [e136dc2]
- Updated dependencies [8e95b21]
- Updated dependencies [a008b83]
- Updated dependencies [363bba7]
- Updated dependencies [7a28dde]
- Updated dependencies [7a6d587]
- Updated dependencies [7d4d90f]
- Updated dependencies [dbb46be]
- Updated dependencies [07d7195]
- Updated dependencies [18bc62e]
- Updated dependencies [4571b1c]
- Updated dependencies [834c3b1]
- Updated dependencies [32a3872]
- Updated dependencies [cd2391e]
- Updated dependencies [eb2862a]
- Updated dependencies [31b3670]
- Updated dependencies [2a4fc42]
- Updated dependencies [92030e1]
- Updated dependencies [d92a6cd]
- Updated dependencies [e360be3]
- Updated dependencies [5db3ba9]
- Updated dependencies [b00aa60]
- Updated dependencies [761d4b5]
- Updated dependencies [8c69520]
- Updated dependencies [92030e1]
- Updated dependencies [d4786fa]
- Updated dependencies [fb66628]
- Updated dependencies [54c5336]
- Updated dependencies [f14528d]
- Updated dependencies [89d5d2d]
- Updated dependencies [ade1ffa]
- Updated dependencies [8866952]
- Updated dependencies [3dcfed0]
- Updated dependencies [18bc62e]
- Updated dependencies [390b080]
- Updated dependencies [1cf6b50]
- Updated dependencies [d5b860e]
- Updated dependencies [c06850d]
- Updated dependencies [f14528d]
- Updated dependencies [d4786fa]
- Updated dependencies [3e0b11c]
- Updated dependencies [d4786fa]
- Updated dependencies [d4786fa]
- Updated dependencies [33c8c67]
- Updated dependencies [87994da]
- Updated dependencies [e1f87b9]
- Updated dependencies [5db3ba9]
- Updated dependencies [c9bea34]
- Updated dependencies [d345b29]
- Updated dependencies [44d0fab]
- Updated dependencies [08ae073]
- Updated dependencies [7e85eb7]
- Updated dependencies [bff0c31]
- Updated dependencies [60e8a8a]
- Updated dependencies [d4786fa]
- Updated dependencies [2f1c968]
- Updated dependencies [577e803]
- Updated dependencies [e56b79f]
- Updated dependencies [fe00f70]
- Updated dependencies [ef24eb6]
- Updated dependencies [5f819c1]
- Updated dependencies [8f4a0c5]
- Updated dependencies [b31bc32]
- Updated dependencies [b69fed4]
- Updated dependencies [d036724]
  - @bake-native/core@0.13.0

## 0.12.0

### Minor Changes

- 6976504: Support arbitrarily nested CSS `calc()`, `min()`, `max()`, and `clamp()` math expressions mixed with percentages, lengths, viewport units, and `env(safe-area-inset-*)` across native layout, dynamic `gap` relayout, `@keyframes` `translate` interpolation, and 4-value image positions. Removes the obsolete `css-math-mixed` fail-closed rule while keeping non-linear percentage math fail-closed on linear-only image properties.
- e64e89a: Add dynamic item height measurement (`estimatedItemHeight`), chat timeline controls (`stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, and `ListHandle` ref), and accurate per-slot bound/unbound coordinate reporting to `bake-core` for `<List>` across Web, iOS, Android, macOS, and Windows.
- dc62587: Implement native 5-platform support for `text-underline-offset`, `font-variant-numeric` (`normal`, `tabular-nums`, `proportional-nums`, `lining-nums`, `oldstyle-nums`, `slashed-zero`), `::placeholder` (`color`, `opacity`, and `color-mix(in <space>, currentcolor <p>%, transparent)`), and outside `list-style-type` markers (`disc`, `circle`, `square`, `decimal`, `decimal-leading-zero`, `lower-alpha`/`lower-latin`, `upper-alpha`/`upper-latin`, `lower-roman`, `upper-roman`), while keeping unsupported values fail-closed.
- 0bacc96: Harden native Web/ECMA runtime APIs against WHATWG/W3C/Bun conformance suites and add missing standard globals (`Event`, `CustomEvent`, `EventTarget`, `structuredClone`, `Performance`/`PerformanceObserver` User Timing APIs, full `console.*` methods, `requestIdleCallback`/`cancelIdleCallback`, and `Float16Array` allow-list promotion).

### Patch Changes

- 07c08d4: Validate inline style CSS custom property (`--*`) values at build time and runtime instead of silently dropping unreadable or unsupported values: emit static custom properties from `styleCss()` to `bake-css-lint` (including cross-source `var()` substitution checks), reject malformed syntax and unlowered/unsupported CSS functions in `bake-css`, and enforce the same checks in `checked-host` and `encodeExtraInlineCss`.
- 72f4e6b: Propagate `-webkit-line-clamp` and `text-overflow: ellipsis` from clamping block containers through `<span>` and nested inline elements, clamp multi-run inline formatting contexts with trailing ellipsis truncation, and forward React inline `display: '-webkit-box'`, `WebkitLineClamp`, and `WebkitBoxOrient` styles on native targets.
- 02b4655: Remove all third-party UI library compat and stand-in modules (`packages/react/src/compat/*` and `packages/react/src/radix/*`, build-time third-party import substitution in `@bake-native/react/compiler`, `cmdk-*` core attributes, and `react-native-module` rule) and enforce the no-third-party-compat repository rule.
- Updated dependencies [731504a]
- Updated dependencies [6976504]
- Updated dependencies [6976504]
- Updated dependencies [f64e6ff]
- Updated dependencies [e65af80]
- Updated dependencies [6976504]
- Updated dependencies [11dec8a]
- Updated dependencies [6976504]
- Updated dependencies [f547be5]
- Updated dependencies [25fc27c]
- Updated dependencies [5ba3b4c]
- Updated dependencies [1028a98]
- Updated dependencies [1364820]
- Updated dependencies [07c08d4]
- Updated dependencies [9ef3116]
- Updated dependencies [0807f1e]
- Updated dependencies [72f4e6b]
- Updated dependencies [6045174]
- Updated dependencies [e64e89a]
- Updated dependencies [6976504]
- Updated dependencies [dc62587]
- Updated dependencies [6516bea]
- Updated dependencies [963484e]
- Updated dependencies [f69c501]
- Updated dependencies [4284737]
- Updated dependencies [02b4655]
- Updated dependencies [fa97243]
- Updated dependencies [e5a9bc7]
- Updated dependencies [67516da]
- Updated dependencies [0bacc96]
- Updated dependencies [3e97393]
  - @bake-native/core@0.12.0

## 0.11.0

### Patch Changes

- 1ee0928: Respect feature-test positions and `const` alias resolution (e.g. `const intl = globalThis.Intl; intl?.Segmenter ? new intl.Segmenter(...) : fallback`) in `intl-unsupported` and fail-closed polarity guard analysis.
- 8f3c4f3: Add deterministic `POST` request body support (`${json:...}`, `${enc:...}`, raw UTF-8 bodies up to 64 KiB), production auth hardening (`onPrepareRequest` unified native interceptor, `sensitiveHeaders` cross-origin redirect stripping, dynamic-origin auth-header exfiltration guard, and declarative cold-start `prefetch.tokenRefresh` with `on401`/`always` modes and storage persistence), and `NativeModuleRegistry` (`KvStorage`/`SecureStorage`) alignment to zero-API Baked Frame-0 `fetch()` prefetching across Web, Desktop GPUI, Android, and iOS.
- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0

## 0.10.0

### Minor Changes

- 5b5632c: Strengthen native fail-closed checks with closed-by-default allow-lists and a react-doctor-style rule registry and diagnostic pipeline:
  
  - Expand `native-support.json` with closed member allow-lists for partial-spec globals (`performance`, `URL`, `console`, `crypto`, `AbortSignal`, `Response`, `WebSocket`, `FileReader`, `DOMException`, `visualViewport`, `document`), page elements (`document.documentElement` / `document.body`), native element ref handles, API event listeners, and Node.js/`react-dom` imports.
  - Enforce polarity-aware feature guards (`typeof X === 'undefined'` no longer bypasses checks), early-return guard propagation, and `globalThis` / API `const` alias tracking.
  - Add static checks for timer string callbacks, `new FormData(form)`, unsupported `fetch`/`Request`/`Blob`/`File`/`Response` options and methods, `getComputedStyle(el, pseudo)`, tracked element handle members/events/canvas contexts, direct `<table><tr>`, Node.js built-in imports, unsupported `react-dom` imports, and Dedicated Worker member/Intl/`importScripts` calls.
  - Add declarative rule metadata, categorized diagnostic pipeline, vendor `importedVia` import-chain attribution for post-bundle `node_modules` findings, post-treeshake `react-dom` / Node.js built-in checks, and `bake check --list-rules`, `bake check --explain <rule>`, `bake check --verbose`, and `bake check --typecheck`.
- 86d7aa0: Add zero-API Baked Frame-0 `fetch()` prefetching across Web, Desktop GPUI, Android, and iOS: `bake build` / `bake check` automatically capture deterministic first-frame `fetch()` calls via differential probing into OTA-compatible `manifest.json` prefetch entries (failing closed on unbakeable calls with 8 `first-screen-fetch-*` rules and `prefetch: false` opt-out), native hosts and Web `<head>` fire safe GET/HEAD prefetches on Frame 0 before hydration, and `fetch()` transparently claims each response once.

### Patch Changes

- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- Updated dependencies [f32eed4]
- Updated dependencies [be47d31]
- Updated dependencies [c3df1a9]
- Updated dependencies [5b5632c]
- Updated dependencies [86d7aa0]
- Updated dependencies [b835cb0]
- Updated dependencies [be47d31]
- Updated dependencies [468b733]
- Updated dependencies [ad0a6be]
- Updated dependencies [be47d31]
- Updated dependencies [1e541d9]
  - @bake-native/core@0.10.0

## 0.9.0

### Patch Changes

- 0a0bc6c: SwiftUI on Android and Windows: `bake dev` now reports the same `ui-swift-ui-target` findings as `bake build`. A SwiftUI component rendered only behind an `import.meta.env.BAKE_TARGET` branch builds in both, including when the branch is in the file that renders a component from another file. React `bake dev` no longer rejects it, and Octane `bake build` no longer rejects a guarded helper component. SwiftUI that renders unguarded still fails both, which Octane `bake dev` used to miss.
- Updated dependencies [1ad7553]
- Updated dependencies [3c4573d]
- Updated dependencies [0c621fe]
- Updated dependencies [50aa659]
- Updated dependencies [2fe7de9]
- Updated dependencies [afad935]
- Updated dependencies [2fe7de9]
- Updated dependencies [6e52d40]
- Updated dependencies [2fe7de9]
- Updated dependencies [9c4677c]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
  - @bake-native/core@0.9.0

## 0.8.1

### Patch Changes

- 3f519e5: Native dev builds now accept the Tailwind CSS that `bake build` accepts, on iOS, Android, macOS and Windows:
  
  - `bake dev` no longer rejects Tailwind's `rounded-full` (`border-radius: calc(infinity * 1px)`). Tailwind folds that value to `2147483647px` only in a production build. The native CSS lowering now folds `calc(±infinity * <length>)` the same way.
  - `bake run <native target>` and `bake dev --once` no longer hand the native check Tailwind's source (`@source`, `@custom-variant`, `@theme`) or an empty stylesheet. They build for production and for development in one process, and Tailwind's per-file cache returned the other mode's result. Each mode now reads its stylesheets as a separate cache entry.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
  - @bake-native/core@0.8.1

## 0.8.0

### Patch Changes

- f3a2ff6: Extract static analysis, fail-closed checks, CSS lowering, resumable QRL extraction, Intl compilation, and `@tsrx/oxc` runtime dependency out of `bake-native` into `@bake-native/compiler`.
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/core@0.8.0
