# @bake-native/codegen

## 0.12.1

### Patch Changes

- Updated dependencies [18bc62e]
- Updated dependencies [18bc62e]
- Updated dependencies [7d4d90f]
- Updated dependencies [18bc62e]
- Updated dependencies [18bc62e]
- Updated dependencies [89d5d2d]
- Updated dependencies [18bc62e]
  - @bake-native/core@0.12.1
  - @bake-native/compiler@0.12.1

## 0.12.0

### Patch Changes

- b92151f: Qualify Kotlin `toJS()` record and union field reads (`this@<Type>.<field>`) inside `buildMap` so `MutableMap` properties like `size`, `keys`, `values`, and `entries` cannot shadow spec fields such as `FileInfo.size` or `PickedDocument.size`.
- 4284737: Remove the retired global `native` proxy and per-platform host bootstrap JS shims across C++, Android, iOS, and Desktop GPUI. `NativeModuleRegistry`, `hasNative`, `invoke`, and `viewCommand` now dispatch directly through the internal `__bn` JSI bridge and host metadata globals with zero host-prelude JS evaluation at Hermes boot.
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
  - @bake-native/compiler@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0
  - @bake-native/compiler@0.11.0

## 0.10.0

### Patch Changes

- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- be47d31: A registry view can implement its renderer-element fallback in JSX: `*.portable.tsx` counts as an implementation on every target, like `*.portable.ts`, and a desktop app registers no Rust view for it. The `enriched-markdown` view (1.0.4) uses it to render Markdown on macOS and Windows.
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
  - @bake-native/compiler@0.10.0

## 0.9.0

### Patch Changes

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
- Updated dependencies [0a0bc6c]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
  - @bake-native/core@0.9.0
  - @bake-native/compiler@0.9.0

## 0.8.1

### Patch Changes

- e580eab: Load custom and registry desktop native modules dynamically in prebuilt `bakenative-app` without requiring `--bakenative`, Hermes source builds, or GPUI host recompilation:
  
  - Add the `bake_desktop_plugin_v1` C ABI dynamic plugin loader to `bake-host-gpui` / `bakenative-app` (`--plugin`, `BAKE_DESKTOP_PLUGINS`, `.app/Contents/Frameworks/libBakeAppModules.dylib`, and sibling `bake_app_modules.dll`), plus dynamic FormatJS desktop Intl library loading in `bake_jsi`.
  - Add `@bake-native/codegen` plugin generators (`desktopPluginFiles`) for self-contained macOS Swift `.dylib` plugins (compiled with `xcrun swiftc`, zero Rust/Cargo) and lightweight standalone Windows Rust `cdylib` plugins (zero `bake-host-gpui`/Hermes).
  - Automatically compile, cache, load, stage, and code-sign desktop native module plugins in `bake dev`, `bake run`, `bake package desktop`, and `bake native link --target windows`.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [3f519e5]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
  - @bake-native/core@0.8.1
  - @bake-native/compiler@0.8.1

## 0.8.0

### Patch Changes

- e55878b: Extract native module/view spec parsing, cross-platform codegen, linking, dependency and implementation checks, permissions, and registry operations into `@bake-native/codegen`.
- Updated dependencies [f3a2ff6]
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/compiler@0.8.0
  - @bake-native/core@0.8.0
