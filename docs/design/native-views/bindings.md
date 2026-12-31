# Native view bindings: Swift ⇄ C++ interop and kolibri, as generated

> **TL;DR** The generator binds commands without Objective-C or hand-written JNI. Swift reaches C++ through interop and a table of C function pointers; Kotlin goes through kolibri. `bake build --xcframework` without `--embed-runtime`, and `bake package`, refuse a bundle with views. No host consumes these bindings today.

Status: Built in the generator, unused by hosts · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

A command crosses JSI (C++) into Swift or Kotlin. The design wanted one typed conversion, no `@objc`, no fbjni, and no lookup by name.
The runtime half those bindings target (`native/apple/Runtime/NativeViews.swift`, `bake-host-windows`) has since been removed.

## Decision

We will keep generating these bindings as below, and track the missing host side as a risk.

### Apple: Swift ⇄ C++ interop, SwiftPM only

| Piece | What the generator or linker does |
|---|---|
| No Objective-C | generated Swift has no `@objc`, `NSObject`, selector, `.mm` or bridging header (`native-views.test.ts:259`) |
| Command path | `<Name>ViewJSI.h` reads the arguments on the JS thread, calls `Commands::<command>` in `<Name>ViewJSIApple.cpp`, a C function pointer, a `@convention(c)` thunk, then `call<Command>(node:…)` |
| Why a table | a generic Swift class (`<Name>ViewSpec<V>`) cannot be exposed to C++, and SwiftPM does not hand a Swift target's generated header to a C++ target |
| SwiftPM targets | per view: `<Name>ViewJSI` (C++), the Swift base, and the implementation (plain Swift) |
| Interop flags | the base builds with `.interoperabilityMode(.Cxx)` and `-disable-cxx-interop-requirement-at-import` (`native-link.ts:584`), and imports the C++ module `internal` (`native-views.ts:1164`) |
| Why the flag | interop is viral: a plain-Swift importer fails with "module was built with C++ interoperability enabled". With the flag and the internal import, the public interface is plain Swift |
| `unsafeFlags` | fine for the repository's path dependents; a remote SwiftPM dependent needs the app-package build below |
| Toolchain | first built with Swift 6.4.2 and Xcode 26 on the `native-views-apple` branch (design record) |
| C importers | the header Swift imports is empty to C (`#ifdef __cplusplus`, `native-views.ts:1211`) |
| Platforms | the registration package declares macOS 14 and iOS 16 by default (`native-link.ts:519`) |

`bake package ios` and `bake package spm` refuse an app with views of its own, rendered or not (`refuseOwnViews`, `packages/cli/src/build-package.ts`).
The reason: the runtime framework links the core and JSI hidden, so the glue cannot reach their C ABI.
A plain `bake build` writes the SwiftPM registration package instead ([app-views.md](app-views.md)).

The generated registration still emits `BakeNativeAppViews.views()`, typed `[any BakeNativeNativeViewType.Type]` (`native-link.ts:616-627`). No source under `native/` defines that type.
For registry modules of kind `view` (`customViews`, `native-link.ts:107`) it also emits `registerCustomViews()`, which calls `BakeNativeCustomViewRegistry.shared.register(name:)`: the live path.

### Android: kolibri, generated only

| Piece | Today |
|---|---|
| Entry points | `<Name>ViewSpec.kt` with `@CalledFromNative` methods, bridged by `<Name>ViewAndroid.h`; no fbjni, no hand-written `Java_*` |
| Host side | `BakeNativeNativeView` and `BakeNativeViewsAndroid.h`, which the generated files import, do not exist under `native/` |
| Kotlin | 2.4.20 (`native/android/gradle/libs.versions.toml:3`) |
| C++ runtime | the shared `libbakehermes.so` links `c++_shared`, as kolibri's Prefab package requires; the static build links `c++_static` into `libbakenative.so` (`tools/build-hermes/android/CMakeLists.txt:9-33`) |
| Core channels | not on this path: modules reach Kotlin through JSI `invoke_module` |

The design's libc++ choice was option 1, one `libc++_shared.so` per APK. Its rejected options were kolibri built static from source, and a second `libbakeviews.so` with two C++ runtimes in one process.

### Windows: removed

The Rust host (`bake_runtime::native_views`, `extern "C"` entry points `bake_view_<name>_<command>`, `WM_BAKE_VIEW_*` messages, Media Foundation in a child HWND, the `--video-test` run) went with `bake-host-windows`.
The generated `<snake>_view_spec.rs` still names `bake_runtime`. Desktop now runs on `bake-host-gpui` ([runtime.md](runtime.md)).

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Generated code has no JSON on the prop and event path, and no Objective-C | `pnpm exec vitest run packages/core/native-views.test.ts -t "no Objective-C"` | `1 passed` | ✅ 2026-12-12 |
| E2 | The Apple runtime types the bases extend are absent | `git grep -n -e "class BakeNativeNativeView" -e "BakeNativeNativeViewType" -- native` | no output, exit 1 | ✅ 2026-12-12 |
| E3 | No Android host source uses kolibri | `git grep -n -i kolibri -- native/android` | no output, exit 1 | ✅ 2026-12-12 |
| E4 | Packaging refuses views | `packages/core/src/build-package.ts:35-38` | throws `native views (…) are not packaged yet` | ✅ 2026-12-12, read |

## Risks

| Risk | Signal | Response |
|---|---|---|
| An app view's Swift file imports `BakeNativeNativeViews` | a Swift build fails on the missing module | the same fix as [runtime.md](runtime.md): wire the bases into `native/uikit`, or stop generating them |
