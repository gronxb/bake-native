# create-bake-app

## 0.12.1

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

### Patch Changes

- c3df1a9: Fix Android zero-opacity relayout visibility and CSS `animation-fill-mode: forwards` retention, `white-space: pre-line` multi-line height measurement, controlled input clamping and imperative `target.value` updates, `text-decoration: line-through` rendering and CSS/style support, SVG `<img>` rendering when laid out before source decode, animated APNG/GIF/WebP image playback on Android and iOS, React compiler checks for imported `Context.Provider`/`Consumer` and `useMemo` styles, and Android navigation bar contrast in `Theme.App`.
- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.

## 0.9.0

### Patch Changes

- ba9239c: A packaged Windows app no longer opens an empty console window beside it. The desktop host (`bakenative-app`, which `bake package` copies as your app's exe) is now built as a Windows GUI app. It still writes console logs and uncaught errors to stderr:
  
  - `cmd /c "MyApp.exe 2> crash.txt"`, Git Bash redirection and pipes capture them as before, so `bake symbolicate --target windows` keeps working.
  - Started from a terminal without redirection, the app prints them in that terminal.
  - Windows PowerShell does not wait for a windowed app, so `& .\MyApp.exe 2> crash.txt` captures nothing there. Run it through `cmd /c` as above.
  
  The release toolchain build now refuses a console-subsystem `bakenative-app`. Apps made from the Windows template print to the terminal they are started from in the same way.

## 0.8.1

### Patch Changes

- e580eab: Load custom and registry desktop native modules dynamically in prebuilt `bakenative-app` without requiring `--bakenative`, Hermes source builds, or GPUI host recompilation:
  
  - Add the `bake_desktop_plugin_v1` C ABI dynamic plugin loader to `bake-host-gpui` / `bakenative-app` (`--plugin`, `BAKE_DESKTOP_PLUGINS`, `.app/Contents/Frameworks/libBakeAppModules.dylib`, and sibling `bake_app_modules.dll`), plus dynamic FormatJS desktop Intl library loading in `bake_jsi`.
  - Add `@bake-native/codegen` plugin generators (`desktopPluginFiles`) for self-contained macOS Swift `.dylib` plugins (compiled with `xcrun swiftc`, zero Rust/Cargo) and lightweight standalone Windows Rust `cdylib` plugins (zero `bake-host-gpui`/Hermes).
  - Automatically compile, cache, load, stage, and code-sign desktop native module plugins in `bake dev`, `bake run`, `bake package desktop`, and `bake native link --target windows`.
- f5fc7bd: Fill the shadcn template `CardFooter` background to the card's bottom edge. The footer's muted band used to stop at the card's bottom padding, leaving a strip under the Reset and Increment buttons.

## 0.8.0

### Minor Changes

- 54c9878: Enable first-class prebuilt desktop execution and packaging on macOS and Windows without requiring `--bakenative`, local Rust, or Hermes source builds for standard apps, and complete the desktop distribution pipeline with macOS Developer ID code signing, Hardened Runtime entitlements, and notarization (`xcrun notarytool` + `stapler`), Windows Authenticode signing (`signtool` / custom `signCommand`) and MSIX packaging (`makeappx`), desktop `BakeNativePackage.json` OTA compatibility checks (`bake release check --against`), and versioned desktop update feed manifests (`latest-mac.json` / `latest-windows.json`).

## 0.7.2

No changes in this release.

## 0.7.1

### Patch Changes

- 97c1048: Hide the default empty `UINavigationBar` on the root `UINavigationController` in the iOS app template (`ios/App/App.swift`) so headerless templates (`blank`, `shadcn`) no longer receive a 44pt phantom top safe-area inset while `<Header>`-based screens (`router`) continue revealing the navigation bar automatically.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- 547c7c8: Open the selected iOS simulator in Device Hub on Xcode 27. Include the Android runtime with the CLI so new apps can run on an emulator without a BakeNative checkout or a separate Maven repository.
  
  Keep React Fast Refresh from reading native module members when registering exports. Resolve the Android launcher activity before starting a standalone build.

### Patch Changes

- bf25bf3: New native apps use BakeNative icons. React and Octane router starters center their content, show Go About on Home, and hide the tab bar on About and Message. Android stacks now slide and fade by default on push and back. Edge-to-edge pages extend behind pinned bars on Android and iOS.

## 0.3.0

### Minor Changes

- cb4aebd: Add tab() and tabs() to the React and Octane routers. Each visited tab keeps its own navigation stack and screen state. Reselect a tab to return to its root. The router starter now includes Home, Inbox and Settings, and --template tabs selects the same starter. Rebuild mobile hosts and refresh the BakeNativeScreen spec before using tabs.

## 0.2.0

### Minor Changes

- db28191: Generate a responsive Base UI dashboard for the React shadcn starter. Choose a light and dark accent pair with --theme.

### Patch Changes

- f761739: The React and Octane blank starters now show Hello World, a counter, the file to edit and links to the docs and examples. Replace the root App file to remove the whole example. The generated agent notes explain how to find the app's configuration, source files and verification commands.
- 416b843: Add a router starter with native headers for React and Octane. New apps pin screens and the selected router to the versions published under the npm latest tag when the app is created.

## 0.1.0

### Minor Changes

- 96eec81: Streamline and unify the `bake` CLI surface:
  - Remove `--bake` from `bake build` (frame 0 is always baked unless `bake: false` in `bake.config.ts`) and remove legacy `bake native new --spec`.
  - Move standalone Octane AOT checking from top-level `bake aot` to `bake check --aot`.
  - Split `bake package` into explicit subcommands (`ios`, `spm`, `desktop`, `check`, `host-check`), moving `bake build --xcframework` into `bake package spm` and `bake package --standalone` into `bake package desktop`.
  - Group registry module commands under `bake module <add|diff|status|upgrade|remove>` while keeping `bake add` as a top-level shortcut, and add `--json` to `module remove` and `registry build`.
  - Unify target naming (`web`, `ios`, `android`, `mac`, `windows`) and `-t/--target` flags across commands, rename `native new --target` to `--kotlin-package`, rename `release fingerprint --check` to `--compare`, and replace `inspect net route --abort [CODE]` with `--abort` / `--abort-code CODE`.
  - Harden option validation, exit codes (`1` for check/compare failures), `--json` output, and `bake.config.ts` forwarding across `build`, `check`, `dev`, `package`, `release`, `native`, `module`, and `inspect`.
- 96eec81: Replace `bake create` with the standalone `create-bake-app` scaffolder (`pnpm create bake-app`) with interactive prompts and `blank`, `tabs`, and `shadcn` templates for React and Octane.
- 96eec81: Define native modules and views in the host, or generate bindings from TypeScript with `bake module` and `bake view`. Wrap host calls with `invoke` without a spec. Calls without a spec now report missing modules at runtime. New greenfield hosts register linked registry implementations automatically after a rebuild. Embedded hosts choose what to register.
- 96eec81: Install the CLI as `bake-native` and keep using the `bake` command. Configure Vite plugins, aliases and definitions in the `vite` field of `bake.config.ts`. The CLI supplies Vite 8 and the required web and native transforms. New apps no longer need a separate Vite installation.
- 96eec81: Add on-demand synchronous lazy `.hbc` chunks (`__bn.evalChunk`) with zero-cascade content-hashed Delta OTA, ultra-lightweight `--resumable` / `--resumable-idle` boot shells, automatic `createRouter` per-route chunk splitting and immutable `vendor` chunk isolation, Octane Phase 2 single-screen and per-screen 0-hydration QRL (`__bn.bakedNode` / `__bn.bakedNodeIndex`), and Pre-Hermes interaction capture/replay on iOS and Android.
- 96eec81: Enable single-codebase Micro-Native greenfield and brownfield packaging: allow `app` in `bake.config.ts` alongside `bake package ios|android|spm`, add `bake package android` for runtime-free feature AARs verified by `checkAar`, update iOS XCFramework packaging to `BakeNativeRootView` with both full-screen and inline (`fitsContent: true`) embedding, and add `package:ios` / `package:android` scripts to `create-bake-app`.
- 96eec81: Build, install and run standalone iOS and Android apps with `bake run`. Discover devices and check prerequisites with `bake devices` and `bake doctor`. Export standalone builds, SwiftPM features and Android AARs from the same project.
- 96eec81: Install a single-runtime screen host in new Android and iOS apps. Existing hosts can register native transition templates on their root view before loading the bundle.
- 96eec81: Separate the `bake` CLI, compiler, bundler, and native toolchain dependencies into `bake-native`, slim `@bake-native/core` down to a zero-dependency shared runtime with consolidated exports (removing internal subpaths such as `./rn-apis` and `./rn-style`), move Octane-specific AOT checks and native view codegen into `@bake-native/octane/compiler`, and open `BakeConfig.renderer` to any renderer string.
- 96eec81: Extend `bake run` across all five targets (`ios`, `android`, `mac`/`macos`, `windows`, and `web`). Running `bake run <target>` builds the native host when needed and starts HMR development mode by default, while `--release` builds and launches the release app (or serves the production `dist/web` bundle for web). Update `create-bake-app` templates to wire debug-only HMR dev support in the macOS and Windows GPUI hosts and generate `bake run <target>` scripts for every selected platform.

### Patch Changes

- 96eec81: Add a shake menu with a floating FPS and memory monitor to new iOS and Android debug apps.
- 96eec81: Runtime files now ship by directory. Update imports that used these removed entry points.
  
  - Use `@bake-native/react/signal` for `signal/reconciler` and `signal/list`.
  - Use `@bake-native/octane/signal` for `signal/adapter`.
  - Import `resolveOctaneConfig` from `@bake-native/octane/compiler`.
  - Import scenario helpers from `@bake-native/core/host` in place of each renderer's `testing/native-scenarios`.
  
  Removed the obsolete `directStyleBindings` helper from `@bake-native/core/host` after the migration to Signal Engine.
- 96eec81: Move ScreenStack to the renderer. Import it from `@bake-native/react/screens` or `@bake-native/octane/screens` and keep `@bake-native/screens` installed for the shared host and transition controls. The previous renderer subpaths of `@bake-native/screens` have been removed.
- 96eec81: New apps include agent skills for building and verifying app flows, finding registry modules and implementing missing native APIs and views.
- 96eec81: Show build progress and timed results in interactive terminals. Use arrow keys to choose devices, signing teams, and starter options. The renderer and starter answers now select a single named template such as `react-tabs` or `octane-shadcn`. Piped output and JSON reports keep their existing formats.
