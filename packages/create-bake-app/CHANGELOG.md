# create-bake-app

## 0.17.0

No changes in this release.

## 0.16.0

### Patch Changes

- d8765f2: Generated Android apps now tell you to run `pnpm build:android` before Kotlin compilation if `dist/android/app.hbc` is missing.
- 4915832: Fix native builds of the React blank and router starters by moving the logo animation from the SVG to its enclosing view.

## 0.15.0

### Minor Changes

- da2d58e: On macOS and Windows, set `app.desktop.window.titleBar` to `'overlay'` in `bake.config.ts` and place `<Window.TitleBar>` at the top of your React or Octane app. Use its `Leading`, `Center` and `Trailing` sections for navigation, a title and actions. The window keeps its native controls and you can drag it by the empty space. Rebuild your desktop app to use the new host.

## 0.14.0

### Minor Changes

- 806b176: `hidden` works on the primitives of `@bake-native/react` and `@bake-native/octane`, as in HTML: `<View hidden={!open}>`. The element is not drawn, takes no room, and neither screen readers nor the Tab key reach it. `true`, `""` and `"hidden"` hide.
  
  - **A `display` of the app wins over `hidden`**, from a class or from `style`, as in browsers. In an app made from a shadcn template `hidden` wins over both, because the template now has the rule of Tailwind's preflight for native targets too. A Tailwind app made with version 0.13.0 or earlier needs this rule inside the `@layer base` block of its stylesheet, or a view with `hidden` and `flex` is hidden on the web only: `[hidden]:where(:not([hidden='until-found'])) { display: none !important; }`
  - **The build refuses `hidden="until-found"`**, which needs the find in page of a browser.
  - **Breaking change.** The build refuses `hidden` on `Modal`, `Overlay`, `List`, `Slider`, `Chart`, `WebView`, `KeyboardAwareScrollView` and `KeyboardToolbar`. Before, most of them ignored it. Use `visible` on a `Modal` and an `Overlay`, and put the others in a `<View hidden>`.
  - **A view from `defineCustomView` takes `hidden` too.** If you wrote a `renderWeb` for it, put `hidden` on the element that you return.

### Patch Changes

- a9e01db: New apps on Android 9 get the system's light or dark theme. The theme of the template had a parent that exists only from Android 10.
- afa3d8c: A debug build of a new iOS app shows a JavaScript error that no code catches in a red panel. Before, the saved first screen could look fine while its JavaScript had stopped. In an existing app, set `rootView.showsUncaughtErrors = true` under `#if DEBUG` before loading the bundle. Release builds stay as they are.
- 3802f79: **Breaking change.** An app may look different after the update:
  
  - **iOS: light text in the bars** now needs `color-scheme: dark` or a dark page.
  - **iOS and Android: the area around the page** is no longer colored by a partly transparent color, or by the color of a box under its picture.
  
  On iOS, the text of the header, tab bar and status bar, and the keyboard, follow the page they are over, in light and in dark mode. Before, a dark `html`, `body` or first page already made the bars dark, also over the pages pushed from it. Otherwise the header and tab bar followed the system's light or dark mode. A light page in a dark system no longer gets a white title. An open keyboard changes at the next focus.
  
  For light bar text, put `color-scheme: dark` on `html` or paint the page dark: a dark system alone no longer does it.
  
  On iOS and Android, the color around the page, such as under the status bar, comes from the same box as the text color of the bars. It is the opaque color of a box that fills the page, an inner box before the one around it, else that of a box around the page, else that of `html` or `body`, else the canvas. A page painted on a full-size wrapper now colors it over a `body` with another color. A partly transparent color, on a box, `html` or `body`, no longer does. A box with a gradient or an image over its color gives no color any more, where Android used the color under the picture. An iOS page with `color-scheme: dark` and no color now has a dark canvas instead of a white one.
  
  On iOS, a page pushed onto the stack that has no color of its own no longer shows the color of your first page. It shows the color your host app gave the root view, else the canvas, which is white. If your first page is dark, light text on the next one is then on white. Put `color-scheme: dark` on `html`, or give `html`, `body` or that page a color.
  
  A navigation bar the host app styled keeps its look over light and dark pages. A bar with only a `tintColor` keeps its button color. Before, both were replaced where the page made the bars dark, and every `Header` removed an appearance set on the view controller's `navigationItem`. Set `syncsHostSystemChrome` to let the page style the bar.
  
  A dark page no longer makes the host app's view controller dark, only its own root view. Alerts, sheets and the built-in share sheet follow the page.
  
  New iOS apps set the status bar text from the page, also under a `Header`. To get this in an app you made before, change two places in `ios/App/App.swift`:
  
  1. In `RootViewController`, add `override var preferredStatusBarStyle: UIStatusBarStyle { rootView.preferredStatusBarStyle }`. In its `viewDidLoad`, add `rootView.onPreferredChromeStyleChanged = { [weak self] in self?.setNeedsStatusBarAppearanceUpdate() }`.
  2. Add this class, and create it in `SceneDelegate` in place of `UINavigationController`:
  
  ```swift
  final class NavigationController: UINavigationController {
    override var childForStatusBarStyle: UIViewController? { topViewController }
  }
  ```
  
  An app with its own navigation controller subclass adds the property there. See [the status bar in the Swift API](https://bake-native.com/docs/reference/swift-api#system-bars).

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
- 7e85eb7: **Breaking change for existing standalone mobile hosts.** Global `AppState` reads and subscriptions now throw `E_ROOT_CONTEXT` when the host has no app-level root or multiple roots. Declare the single app root to keep global access, including before mount.
  
  - On iOS, set `rootView.isAppRoot = true` before loading the bundle.
  - On Android, set `rootView.isAppRoot = true` before loading the bundle.
  
  New standalone starters already set this flag. For embedded screens, leave it off and call `useAppState()` from `@bake-native/react` or `@bake-native/octane` to follow the owning screen.

### Patch Changes

- d378bb7: `@bake-native/debugger-frontend` no longer contains Lighthouse and React DevTools, which no BakeNative page uses, and its notices list the third-party code that is in it. The notices of `@bake-native/react`, `create-bake-app`, the Android runtime and the desktop hosts name the copied sources and icons that were missing. For code under MPL-2.0, the notices say where its source is.
- a855d91: Use lowercase primitive tags in React and Octane starters. `bake migrate-primitives` now converts HTML and imported primitive components to these tags, removes unused imports, and preserves generic lists and browser-only files.
- 6788003: In a new shadcn app, a text field on native now has the text color of the theme and a transparent background, as on the web. Before, a `TextInput` with shadcn's classes showed black text on a dark theme, which could not be read.
  
  An app you created earlier does not change. Add this rule inside the `@layer base` block in `src/styles.css`, or put `text-foreground` on the field. Outside the layer, the rule would win over your own classes. The block must not be inside `@supports not (-bake-native: true)`.
  
  ```css
  @layer base {
    .bake-textinput {
      color: inherit;
      background-color: transparent;
    }
  }
  ```
- e24b863: New apps from the shadcn and blank starters now look the same on native as on the web. In the shadcn starters, lines between rows and beside the sidebar use the border color instead of the text color, text uses the Geist font, and the page has no 8px edge. The blank and router starters follow the system color scheme.
  
  In the shadcn starters, CSS that you paste as `@layer base { … }` now also decides in a production web build. Before, Tailwind's preflight could reset it there, although it was right in `bake dev`.
  
  An app you created earlier does not change. To fix it, edit `src/styles.css`.
  
  In a blank or router app, replace the first `@supports not (-bake-native: true)` block with this line:
  
  ```css
  :root { color-scheme: light dark; }
  ```
  
  In a shadcn app:
  
  1. Give the preflight its own layer. Change both lines together, because one alone lets the preflight reset your rules:
  
  ```css
  @layer theme, preflight, base;
  @import "tailwindcss/preflight.css" layer(preflight) supports(not (-bake-native: true));
  ```
  
  2. Move `@theme inline { … }` and `@layer base { … }` out of their `@supports not (-bake-native: true)` blocks, and add `margin: 0;` to the `body` rule.
  
  If your `src/styles.css` already has an `@layer app { … }` block, it keeps working. Its rules win over `@layer base`. Write `@layer theme, preflight, base, app;` in step 1.
- 8e95b21: Set explicit row directions for the React shadcn starter’s navigation icon and buttons.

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
