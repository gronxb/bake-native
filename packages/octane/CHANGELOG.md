# @bake-native/octane

## 0.12.1

### Patch Changes

- Updated dependencies [18bc62e]
- Updated dependencies [18bc62e]
- Updated dependencies [7d4d90f]
- Updated dependencies [18bc62e]
- Updated dependencies [89d5d2d]
- Updated dependencies [18bc62e]
- Updated dependencies [f01f2bc]
  - @bake-native/core@0.12.1
  - bake-native@0.12.1

## 0.12.0

### Minor Changes

- e64e89a: Add dynamic item height measurement (`estimatedItemHeight`), chat timeline controls (`stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, and `ListHandle` ref), and accurate per-slot bound/unbound coordinate reporting to `bake-core` for `<List>` across Web, iOS, Android, macOS, and Windows.

### Patch Changes

- 1364820: Emit a clear, deduplicated hydration mismatch warning (via `console.warn` and `__bakeReportWarning`) when the first-frame `.baked` snapshot differs from the initial client render in text content, element kind/custom type, missing baked nodes, or unclaimed baked siblings, while still self-healing to the live client render and staying silent when the baked frame matches.
- ea1862c: Guard the web-only `node.scrollTop` assignment in `@bake-native/octane`'s `<List>` (`syncDomScroll`) with `import.meta.env.BAKE_TARGET === 'web'` so native builds (`ios`, `android`, `mac`, `windows`) pass the `element-scroll-write` fail-closed check while preserving web timeline scrolling behavior.
- e5a9bc7: Support system text-size scaling (`fontScale`) across `.baked` first-screen snapshots and live JS metrics (`Dimensions.get('window').fontScale`, `PixelRatio.getFontScale()`, and `useWindowDimensions().fontScale`) on iOS Dynamic Type, Android `fontScale`, Windows Accessibility Text size, and Web.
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
  - bake-native@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [1ee0928]
- Updated dependencies [d424141]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0
  - bake-native@0.11.0

## 0.10.0

### Patch Changes

- be47d31: - The error message that an invalid field's `aria-errormessage` points to becomes part of the field's accessible description, as in Chromium. iOS and the desktop hosts expose it (VoiceOver, AXHelp, UI Automation HelpText); the Android host does not yet expose a description.
  - `offsetWidth`/`offsetHeight`, `clientWidth`/`clientHeight` and `scrollWidth`/`scrollHeight` are whole pixels, as in browsers.
  - Typing into an uncontrolled field, or a field whose text no `value` prop tracks, no longer blanks it on the next render.
  - On macOS, `BottomSheet` renders as a `<dialog>`, as on Windows.
- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- be47d31: A multiline `TextInput` no longer fails the native build. Its native textarea carried `readOnly`, which native targets reject (`attribute-readOnly`), so every Octane app with a multiline field failed `bake build` for iOS, Android, macOS and Windows. `readOnly` now reaches only the web textarea.
- be47d31: The `Slider` from `@bake-native/react/ui` and `@bake-native/octane/ui` now exposes its value to assistive technology (`aria-valuemin`, `aria-valuemax`, `aria-valuenow`) and takes focus, so the arrow, Page Up/Down, Home and End keys move it by its step like a range input. A screen reader on the desktop hosts read 0 for every slider before.
- Updated dependencies [be47d31]
- Updated dependencies [f32eed4]
- Updated dependencies [98361f6]
- Updated dependencies [1e541d9]
- Updated dependencies [be47d31]
- Updated dependencies [c3df1a9]
- Updated dependencies [5b5632c]
- Updated dependencies [86d7aa0]
- Updated dependencies [b835cb0]
- Updated dependencies [be47d31]
- Updated dependencies [be47d31]
- Updated dependencies [468b733]
- Updated dependencies [ad0a6be]
- Updated dependencies [be47d31]
- Updated dependencies [1e541d9]
  - bake-native@0.10.0
  - @bake-native/core@0.10.0

## 0.9.0

### Patch Changes

- 1ad7553: `ActivityIndicator` draws in its `color` on every target. iOS also follows `size`: a 36-point box shows the large system spinner. The web, macOS and Windows draw a turning ring where they drew nothing.
- 1ad7553: Octane's `Chart` takes View's props as React's does: `ref`, `onLayout`, `onKeyDown` and the accessibility props reach the chart instead of being dropped.
- 6e52d40: `Pressable`, `TouchableOpacity` and `TouchableHighlight` now apply `padding`, `paddingVertical` and `paddingHorizontal`. `KeyboardAvoidingView` and `KeyboardStickyView` now pass the other View props on to their View.
- 1ad7553: `TextInput` on the web no longer submits on the Enter that ends an IME word (Korean, Japanese, Chinese). Octane's `TextInput` now runs `onSubmitEditing` on the web, passes it `{ nativeEvent: { text } }` as React does, and forwards `readOnly`, `autoFocus`, `placeholderTextColor`, `numberOfLines` and `onChange`.
- 1ad7553: A Universal UI `Text` whose `textStyle` sets `fontSize` without `lineHeight` gets a line 4/3 of that size on web, Android and Windows, instead of the default 20px line. A large label's box now fits its text, so `Row` and `Column` `alignment` line it up with its siblings.
- 2fe7de9: Universal UI `TextInput` runs `onSubmitEditing` on Android when the keyboard's return key or Enter is pressed while a word is still being composed. It now listens for the host's submit event on native hosts, as the renderer `TextInput` does.
- 1ad7553: On the web, the Enter that runs `onSubmitEditing` no longer clicks the button that the submit focuses. Closing a `BottomSheet` from `onSubmitEditing` returned focus to the button that opened it, and the same Enter pressed that button and opened the sheet again. A `TextInput` now prevents the default of the Enter it submits, as React Native Web does.
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [ee06fc7]
- Updated dependencies [9c286d4]
- Updated dependencies [12c8531]
- Updated dependencies [082ba61]
- Updated dependencies [17d4ff5]
- Updated dependencies [bd25a85]
- Updated dependencies [3c4573d]
- Updated dependencies [0c621fe]
- Updated dependencies [50aa659]
- Updated dependencies [2fe7de9]
- Updated dependencies [afad935]
- Updated dependencies [2fe7de9]
- Updated dependencies [2fe7de9]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [2fe7de9]
- Updated dependencies [bf7b1df]
- Updated dependencies [9c4677c]
- Updated dependencies [0a0bc6c]
- Updated dependencies [2fe7de9]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [429586a]
- Updated dependencies [792b626]
- Updated dependencies [2721bd4]
- Updated dependencies [db6024b]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
- Updated dependencies [0894292]
  - @bake-native/core@0.9.0
  - bake-native@0.9.0

## 0.8.1

### Patch Changes

- Updated dependencies [5ceb4b7]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [a351b69]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [ea7c59a]
- Updated dependencies [a32d9f0]
- Updated dependencies [d4174e0]
- Updated dependencies [3f519e5]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [9570a89]
- Updated dependencies [e580eab]
  - bake-native@0.8.1
  - @bake-native/core@0.8.1

## 0.8.0

### Minor Changes

- 36203be: Add a production crash symbolication pipeline (`bake build` now composes TS/TSX/TSRX → JS → Hermes `.hbc` source maps with deterministic ECMA-426 Debug IDs into isolated `dist/symbols/<target>/`, and `bake symbolicate` resolves Hermes/web stacks, verifies symbol integrity, and integrates with Sentry/crash reporters) and introduce dedicated virtual component testing packages (`@bake-native/testing-react` and `@bake-native/testing-octane`) with `render`, Testing Library-style queries, `fireEvent`, `mockNativeModule`, `emitHostEvent`, `waitFor`, `cleanup`, and `octaneTestPlugin`.
- 6ff2607: Add native SwiftUI `ContextMenu` (`ContextMenu.Trigger`, `ContextMenu.Items`, and optional `ContextMenu.Preview` on iOS 16+, plus flat aliases) to `@bake-native/react/ui/swift-ui` and `@bake-native/octane/ui/swift-ui`, wire `<BakeView>` HTML/CSS portals on iOS SwiftUI hosts, and settle SwiftUI host intrinsic sizing synchronously on the first commit.

### Patch Changes

- Updated dependencies [d2ef979]
- Updated dependencies [e55878b]
- Updated dependencies [f3a2ff6]
- Updated dependencies [36203be]
- Updated dependencies [54c9878]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [d9959f2]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - bake-native@0.8.0
  - @bake-native/core@0.8.0
  - @bake-native/screens@0.3.0

## 0.7.2

### Patch Changes

- Updated dependencies [db5babe]
  - bake-native@0.7.2
  - @bake-native/core@0.7.2

## 0.7.1

### Patch Changes

- bake-native@0.7.1
  - @bake-native/core@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [69776b8]
  - bake-native@0.7.0
  - @bake-native/core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [ca4bbf2]
  - @bake-native/core@0.6.0
  - bake-native@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [dc5082b]
- Updated dependencies [3074a27]
- Updated dependencies [b45a739]
  - bake-native@0.5.0
  - @bake-native/core@0.5.0
  - @bake-native/screens@0.2.1

## 0.4.0

### Patch Changes

- Updated dependencies [547c7c8]
- Updated dependencies [bf25bf3]
  - bake-native@0.4.0
  - @bake-native/core@0.4.0

## 0.3.0

### Minor Changes

- cb4aebd: Add tab() and tabs() to the React and Octane routers. Each visited tab keeps its own navigation stack and screen state. Reselect a tab to return to its root. The router starter now includes Home, Inbox and Settings, and --template tabs selects the same starter. Rebuild mobile hosts and refresh the BakeNativeScreen spec before using tabs.

### Patch Changes

- Updated dependencies [cb4aebd]
  - @bake-native/core@0.3.0
  - @bake-native/screens@0.2.0
  - bake-native@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [ec2533c]
- Updated dependencies [b90fb5c]
- Updated dependencies [ee74b3e]
- Updated dependencies [68e3151]
  - bake-native@0.2.0
  - @bake-native/core@0.2.0

## 0.1.0

### Minor Changes

- 96eec81: Build React apps with `@bake-native/react` and keep existing Octane apps on `@bake-native/octane`. Both adapters use the shared `bake` CLI and native runtime from `@bake-native/core`. Configure fonts in `bake.config.ts` and import app APIs from the adapter root. Universal UI and SwiftUI keep their dedicated entry points. React apps can render long, fixed-height lists with `List` from the adapter root.
  
  Native React builds reject an initial screen containing only asynchronously decoded images or content hidden behind an opaque viewport cover.
  
  React swaps adjacent groups of keyed siblings by moving the smaller group, preserving native views and focus during list reorders.
  
  Rebuild native bundles with `bake build` when upgrading the host. Host protocol 4 uses `.baked` first-frame artifacts and rejects bundles built for older protocols.
- 96eec81: Import `defineConfig` and configuration types such as `BakeConfig` from `bake-native` in `bake.config.ts`. The core and renderer packages no longer export them. Install `bake-native` as a development dependency if your project only uses a global CLI.
- 96eec81: Rename native host package namespaces from `dev.bakenative` to `com.bakenative` (matching `bake-native.com`), replace `Bn*` native host/view prefixes with `BakeNative*` (public entrypoints: `BakeNativeRootView`, `BakeNativeMetrics`, `BakeNativeCustomViewRegistry`, `BakeNativeLinking`) and `Bake*` (views and internal types), and rename Rust crates and C ABI symbols from `bn-core`/`bn-jsi`/`bn_*`/`BN_*` to `bake-core`/`bake-jsi`/`bake_*`/`BAKE_*`.
- 96eec81: Add BakeNative Signal Engine architecture (`bake-core`, `bake-jsi`, `bake-host-gpui`, Signal Android `BakeRecyclerList` and iOS `BakeCollectionList` hosts, binary `.baked` zero-view cold-start adoption, fixed-box `<Text>` zero-layout updates, `hydrateRoot`, and support for `StyleSheet`, `List` and style arrays).
- 96eec81: Add first-party, frame-synchronized keyboard controller primitives (`Keyboard`, `KeyboardAvoidingView`, `KeyboardStickyView`, and `useKeyboardState`) across iOS, Android, and Web, with native `WindowInsetsAnimation` / iOS keyboard transition tracking, ref-counted manual avoidance mode (`Keyboard.setAvoidanceMode`), and interactive scroll-to-dismiss on iOS.
- 96eec81: Remove hidden `'react-native'` bundler auto-aliasing in favor of explicit unified `@bake-native/react` and `@bake-native/octane` root imports (with `tools/rn-doctor.ts` migration diagnostics), unify RN component styling and strict fail-closed prop/a11y contracts, add strictly validated dynamic inline styles and `ref.addEventListener` support, expand native Radix adapters (`label`, `collection`, `roving-focus`), and fix `bake-core` accessibility (56 ARIA roles, `aria-labelledby`, `<label for>`) and layout parity (`ring-1` zero layout inset, CSS Grid `normal` track stretching, anonymous `#text` CSS isolation).
- 96eec81: Support foldable layouts with native child slots, SwiftUI ArrangementView and custom view dependencies. The new arrangement-view and hinge registry entries let apps adopt two panes and angle readings independently.
- 96eec81: Define native modules and views in the host, or generate bindings from TypeScript with `bake module` and `bake view`. Wrap host calls with `invoke` without a spec. Calls without a spec now report missing modules at runtime. New greenfield hosts register linked registry implementations automatically after a rebuild. Embedded hosts choose what to register.
- 96eec81: Add on-demand synchronous lazy `.hbc` chunks (`__bn.evalChunk`) with zero-cascade content-hashed Delta OTA, ultra-lightweight `--resumable` / `--resumable-idle` boot shells, automatic `createRouter` per-route chunk splitting and immutable `vendor` chunk isolation, Octane Phase 2 single-screen and per-screen 0-hydration QRL (`__bn.bakedNode` / `__bn.bakedNodeIndex`), and Pre-Hermes interaction capture/replay on iOS and Android.
- 96eec81: Breaking change for list imports. React and Octane now expose one `List` component. Pass `data`, a fixed `itemHeight` and `renderItem={({ item, index }) => ...}`. Set a height on the list to scroll it independently. Render headers, footers and empty states separately. Use a horizontal `ScrollView` for a short row of cards.
- 96eec81: Octane's `View` and `Text` now cost what their host elements cost. `bake build` puts the host element (`bake-container` and `bake-text` on native targets, `div` and `span` on the web) in the place of a `View` or a `Text` that only passes its props on (`class`, `style`, `nativeID`, `testID`, `accessibilityLabel`), before Octane compiles the file. The view joins the template of the component it is written in, and a `@for` row of built-in views mounts as one template run. A use with a `ref`, a `key` or a spread stays a component, as does every use in a file that has a scoped `<style>` block or uses the imported name as a value.
  
  The AOT check reads these views as the compiler does. A `Text` or a `View` inside a `@for` row is no longer reported as a component in the row (`aot-template-program`). The rules for host elements now apply to them: a `class` or a `style` built at runtime on a `View` or a `Text` is reported as it is on a `div` (`aot-static-style`), and so is an attribute set twice (`aot-control-flow`). A build that passed strict AOT with such a view now fails with the same rewrite the element gets.
- 96eec81: Runtime files now ship by directory. Update imports that used these removed entry points.
  
  - Use `@bake-native/react/signal` for `signal/reconciler` and `signal/list`.
  - Use `@bake-native/octane/signal` for `signal/adapter`.
  - Import `resolveOctaneConfig` from `@bake-native/octane/compiler`.
  - Import scenario helpers from `@bake-native/core/host` in place of each renderer's `testing/native-scenarios`.
  
  Removed the obsolete `directStyleBindings` helper from `@bake-native/core/host` after the migration to Signal Engine.
- 96eec81: Add composable `route('/thread/$id', { component, defaultParams?, defaultSearch?, bake? })`, `group('auth', [...])`, and `createRouter([...], { notFound? })` DSL with framework-agnostic `setScreenGroup()` / `screenGroup()` / `screenGroups()` / `subscribeScreenGroup()` (persisting the active group synchronously for frame-0 cold launch and immediately re-rendering across React and Octane), clean separation of path `route.params` (`defaultParams`) vs query `route.search` (`defaultSearch`) in Rust `bake-core` before Hermes starts (`viewsCreatedOnAdopt === 0`), per-route/per-group `bake: false` opt-out, and terminal `frames/__notFound.baked` 404 support.
- 96eec81: Extend `bake add` and the official module registry to support custom views (`kind: "view"`) with first-class TypeScript/TSX client wrappers (`role: "client"`), deterministic `customViewTypeId(name)` / `defineCustomView` helpers, `BakeNativeCustomView` intrinsic auto-height reporting on iOS/Android/Rust, and automatic `BakeNativeAppViews.registerCustomViews()` generation in `bake native link`.
- 96eec81: Remove the legacy public `native` Proxy export in favor of `NativeModuleRegistry`, and add `unsupported?: 'throw' | 'noop'` to `NativeModuleRegistry.getEnforcing<T>(name, options?)`.
  
  - `NativeModuleRegistry.getEnforcing<T>(name, { unsupported: 'noop' })` returns a safe no-op proxy on unsupported targets (validated at spec-parse time so only sync `void` methods and `onX` events can opt in) and omits the module from `manifest.requires` on targets without an implementation.
  - `registry/modules/haptics` (`2.0.4`) opts into `unsupported: 'noop'`, so importing and calling `Haptics.impact('light')` directly works safely across all targets including Windows without `BAKE_TARGET` guards.
  - `registry/modules/notifications` (`1.2.2`) migrates `push.ts` from `native.Notifications` to the direct `Notifications` spec import.
  - Removes `export const native` from `@bake-native/core`, `@bake-native/react`, and `@bake-native/octane` (keeping `globalThis.native` as the internal host JSI install point).
- 96eec81: Use `createRouter` and `RouterProvider` from the matching router package for both launch routes and in-app navigation. The renderer roots no longer export the previous screen registration helper.
  
  Read the nearest RouterProvider's router with `useRouter()` from a screen or any child component. Pass the app router type to check navigation paths, parameters and search keys across files.
  
  Use `useRouterState(selector)` to subscribe to a value in the navigation history, `useRouterState()` for the whole stack, and `useIsFocused()` to track the active visit.
- 96eec81: Align remaining legacy `direct` names with the Signal Engine naming:
  - Hoist Android host package from `com.bakenative.direct` to `com.bakenative` and rename `bake-host-android/src/direct_jni.rs` to `host_jni.rs`.
  - Rename iOS UIKit source folder `native/uikit/Direct` to `native/uikit/Sources` and `BakeDirectSupport.swift` to `BakeSupport.swift`.
  - Rename JS Signal Engine subpaths and helpers from `direct/` (`createMockBn`, `createOctaneDirectAdapter`, `mock-bn.js`) to `signal/` (`createMockHost`, `createOctaneSignalAdapter`, `mock-host.js`).
  - Rename `tools/direct-catalog-build.mjs` to `tools/catalog-build.mjs` and the `direct-engine` check stage to `signal-engine`.
- 96eec81: Separate the `bake` CLI, compiler, bundler, and native toolchain dependencies into `bake-native`, slim `@bake-native/core` down to a zero-dependency shared runtime with consolidated exports (removing internal subpaths such as `./rn-apis` and `./rn-style`), move Octane-specific AOT checks and native view codegen into `@bake-native/octane/compiler`, and open `BakeConfig.renderer` to any renderer string.
- 96eec81: Expose SwiftUI's `buttonBorderShape` modifier for bordered and glass buttons, including circular icon buttons.
- 96eec81: Add SwiftUI `ContentUnavailableView` for native empty states with a title, symbol and description.
- 96eec81: Add SwiftUI `Link` and `LabeledContent` for native forms and settings.
- 96eec81: Add native SwiftUI row swipe actions for React and Octane. Put the row in `SwipeActions` and its buttons in a `SwipeActionGroup`.
  
  Add the `contentShape('rectangle')`, `labelStyle('iconOnly')`, and `monospacedDigit()` modifiers used by native forms.
- 96eec81: Use `NativeModuleRegistry.get<T>(name)` to look up an optional host module or `getEnforcing<T>(name)` to require it. The CLI tracks these lookups in the bundle manifest. Handwritten interfaces type calls without generating native code.
- 96eec81: Unify React Native-compatible components, hooks, and platform APIs directly on the root exports of both `@bake-native/react` and `@bake-native/octane` (`View`, `SafeAreaView`, `Text`, `Image`, `ImageBackground`, `Pressable`, `TouchableOpacity`, `TouchableHighlight`, `ScrollView`, `List`, `TextInput`, `Switch`, `ActivityIndicator`, `Modal`, `Chart`, `CustomView`, `StyleSheet`, `Platform`, `Dimensions`, `PixelRatio`, `useWindowDimensions`, `Linking`, `Share`, `Alert`, `AppState`), remove the `@bake-native/react/rn` subpath, and enforce root export parity between `@bake-native/react` and `@bake-native/octane` in `tools/check-js-api.ts`.
- 96eec81: Add a controlled BottomSheet to Universal UI with keyboard-aware positioning for forms.
- 96eec81: Add SafeAreaView to React and Octane with CSS safe-area padding on selected edges.
- 96eec81: The `ref` of the built-in `View` gives a `ViewRef` in React and Octane. `ref.current.setTransform(transform().translate(x, y))` and `ref.current.setOpacity(0.5)` move and fade the native view from a frame loop without a render, a batch, a restyle, a layout or a commit. On the web they set the element's inline style. A later render that changes the view's `style.transform` or `style.opacity` shows the declared value again. A native view whose transform or opacity a transition, an animation, `translate` / `rotate` / `scale` or an overriding rule owns is not written, and the reason is logged once (`E_DIRECT_REFUSED`). `ref` on `Text`, `Image` or `Pressable` is an error that says to wrap it in a `View`.
  
  Breaking: the benchmark helper `createDirectTransforms` and its `testing/direct` subpath in `@bake-native/core`, `@bake-native/react` and `@bake-native/octane` are removed. Use a `View` ref.
- 96eec81: React and Octane View refs now accept `setTransform(x, y)` to replace the transform with a translation. The native signal runtime passes both coordinates directly to the host without allocating a transform object for each frame. Large groups of sibling views also mount faster.

### Patch Changes

- 96eec81: Keep the live child order when a new sibling appears before a baked view. The shared renderer and Octane direct adapter reuse matching views and remove unused baked children without clearing the parent.
- 96eec81: Add the built-in Image component with bundled imports, remote sources, and resize modes. Both adapters use the shared image host on native platforms and preserve the image view when its source changes.
- 96eec81: Signal bindings on the inline `transform` or `opacity` of Octane `View`, `Text` and `Image` now take the direct update path. Before, `bake build` and `bake aot --direct` only counted intrinsic elements, so an app whose bindings were all on built-in views sent every change through the batch. `direct.exclude` now covers their styles too.
- 96eec81: Convert all internal `.mjs` sources to `.ts`, make all workspace manifests and `tsdown` build outputs pure ESM `.js` (keeping the IIFE transform at the Hermes boundary), upgrade TypeScript to 7 with `tsrs`, and add `oxlint`, `oxfmt`, and Nx workspace orchestration.
- 96eec81: Fix iOS UIKit `BakeText` single-line subpixel horizontal positioning, cmap `U+2026` ellipsis glyph rendering for line-clamped text, and float-snapped inline span baseline calculation at high DPI.
- 96eec81: Keep postponed iOS screens off the source page until their transition starts and respect the navigation bar when zooming. Move keyboard-aware forms with the keyboard, preserve focus between toolbar actions, and restore the original scroll position during dismissal.
- 96eec81: Keep the selected radio option's value separate from its checked state. On iOS, preserve horizontal drags over scrollable content and respect touch-action when navigating back. Keep the last line of wrapped text visible, let taps reach overlapping content in paint order, and allow a drag to reveal dialog actions hidden by the keyboard.
- 96eec81: Create built-in View containers with the first baked frame on native targets. React and Octane share the host kind and use a platform opacity update when the view's other paint and layout properties stay the same. Eligible opacity changes reuse the computed style and layout.
  
  React and Octane Text share a built-in native text kind with the core's baked and live text runs. UIKit updates changed text runs without reconfiguring the surrounding view.
- 96eec81: Wire bounded-height `List` to native `UICollectionView` (`BakeCollectionList`) and `RecyclerView` (`BakeRecyclerList`), add direct zero-commit `set_custom_floats` / fixed-box `set_text` fast paths, cache frozen style objects in `style-keys.js`, and quantize page-scroll JS event dispatches.
- 96eec81: Upgrade Octane to 0.32.2 and optimize the Octane native runtime path: disjoint sibling updates commit in one batch without re-rendering parents, built-in View/Text/Image components avoid wrapper owners and runtime target branches, List adds optional signal-driven `renderSlot`, host handles share prototypes with lazy listener maps, and `bake-core` deduplicates already-baked scoped stylesheets.
- 96eec81: Upgrade to unpatched Octane 0.34.0 (removing `patches/octane@0.32.2.patch`) now that `driver.mutations` and `capabilities.mutableBatches` are upstream, and align `@bake-native/octane` and Signal Engine host mutations with Octane 0.34.0's contract.
- 96eec81: Octane views with a signal bound to a numeric inline translation can move in one native call per view. Mixed layout updates and CSS motion keep their ordinary commit behavior.
- 96eec81: Declare the Octane root as a named component that mounts `RouterProvider` for native builds.
- 96eec81: Update the recycled slots that change rows when scrolling a List. Existing slots still render current items when the parent updates.
- 96eec81: Move ScreenStack to the renderer. Import it from `@bake-native/react/screens` or `@bake-native/octane/screens` and keep `@bake-native/screens` installed for the shared host and transition controls. The previous renderer subpaths of `@bake-native/screens` have been removed.
- 96eec81: Improve cross-platform React Native primitive parity and compiler diagnostics: add `pointerEvents` style support, imperative `ScrollView` handle (`scrollTo`/`scrollToEnd`), async multi-button `Alert.alert`, CSS `translateY` transforms in `KeyboardAvoidingView`/`KeyboardStickyView`, full-viewport `Modal` sizing and hoisted modal frame offset preservation on UIKit, clamped `setContentOffset` on UIKit, `Text` `numberOfLines` clamping on native targets, forwarded `Pressable` function-style/children handling in host-call rewrites, static `SpreadElement`/`undefined`/parameter style tracking in the React compiler, and linear-time string scanning in `fail-closed` analysis.
- 96eec81: Fold `@bake-native/core/swift-ui`, `@bake-native/core/devtools`, and `@bake-native/core/testing/native-scenarios` into `@bake-native/core/host` (with lazy global hook installation in `devtools.js`), narrowing `@bake-native/core`'s package exports to 7 entries while preserving `@bake-native/react` and `@bake-native/octane` public subpaths.
- 96eec81: Subscribe to screen group changes during the initial commit so the first navigation tap works when it wakes a resumable Octane screen.
- 96eec81: Add a SwiftUI BottomSheet onDismiss callback for work that must wait until the sheet has closed.
- 96eec81: Support full-screen SwiftUI sheets on iOS with the same controlled dismissal events. Add the native Close button role, secondary foreground style and list row backgrounds used by native settings and subscription forms.
- 96eec81: Add `autoFocus` and `readOnly` to `TextInputProps` type declarations to match the existing runtime implementation and prop contract.
- 96eec81: Support `onKeyDown` on `TextInput` and `Modal` across web and native targets so multiline composers can handle desktop keyboard shortcuts (such as Enter to send vs Shift+Enter for a newline) and modal dialogs can handle Escape key dismissal.
- 96eec81: Support `onKeyDown` on `View` and `Pressable`, and `aria-current` on shared primitives across `@bake-native/react` and `@bake-native/octane`.
- 96eec81: Fill virtual page lists from the native viewport after mounting, so the first screen has enough rows before you scroll. Keep the list's document position stable when layout updates during a scroll.
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
  - @bake-native/core@0.1.0
  - @bake-native/screens@0.1.0
  - bake-native@0.1.0
