# App-declared views, the build and the manifest

> **TL;DR** An app declares a view in `native/views/<Name>.native.ts`. `bake build` links every view the app has, rendered or not, fails with `view-<name>` where a target has none, and signs them into `requires.views`. Windows refuses app views; Android refuses their commands.

Status: Build side done; native app views do not compile against today's hosts · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

A bundle can be updated over the air, so it must never render a view its host binary lacks or has with another shape.
An app also needs its own views, not only the first-party ones, built from the same spec.

## Decision

We will treat a used view like a native module: found in the live markup, checked per target, registered statically, and matched by signature.

| Step | What happens | Where |
|---|---|---|
| Find | `markupIssues().views`: a `bake-*` plan with `data-bake-view`, or an element a view backs (`<video>`), that something live renders; an imported but never rendered component does not count | `packages/core/fail-closed.ts:1604-1850` |
| Check | a used view with no implementation on the target is `view-<name>`, naming the target, the spec and the reason | `build.ts:1252-1257`, `native-views.ts:2006-2038` |
| Sign | `requires.views: { "<Name>": "<signature>" }` in `manifest.json` | `build.ts:1510`, `viewRequires` |
| Register | `BakeNativeAppViews` (Swift enum, Kotlin object, `VIEWS` in the Rust crate) with each view's build unit | `native-link.ts:623`, `:728`, `:869` |
| Package | `bake package` writes `provides.views`: the host's views and the app's own, rendered or not. `ios` and `spm` refuse an app with views of its own | `package.ts` `packageManifest`, `build-package.ts` `refuseOwnViews` |
| Match | a bundle's `requires.views` must be in `provides.views` with the same signature; a package without `views` has none | `packages/core/compat.ts:365-378`, `tests/compat/cases.json:140-148` |

Hand-written `data-bake-view` or `data-bake-props` on a native intrinsic tag is the `view-marker` error (`packages/react/compiler.ts:472-475`).
Importing the removed `@bake-native/octane/video` is `view-video-removed` (`packages/core/src/build-bundle.ts:211`).

### First-party views

`native-support.json` `views` lists only `Video`: targets windows, mac, ios and android, `element: "bake-view-video"`, id `view-video`.
It has no `build` unit: the player is part of every host.
`BlurView`, `CameraView`, `LottieView`, `MapView` and `WebView` have a spec and a web element in `packages/core/views/`, but no `views` entry.

### App views

| Item | Rule |
|---|---|
| Spec and output | `native/views/<Name>.native.ts`; generated into `native/views/generated/`; web implementation `native/views/<Name>.web.js` |
| Native sources | default `native/views/<kebab-name>/apple/` and `.../android/` (`MapView` → `map-view`); `bakenative.views.<Name>.<family>` in `package.json` wins for that family |
| Apple | `appViewUnit` compiles three SwiftPM targets in `.bake/native/<target>`: `<Name>ViewJSI` (only with commands), `BakeNativeAppView<Name>Spec`, `BakeNativeAppView<Name>` |
| Apple runtime | without commands, an app view links the prebuilt runtime from npm; with commands it needs the BakeNative source checkout |
| Class | found in the app's files: a class extending `<Name>ViewSpec` or `BakeNativeCustomView` (`native-link.ts:351`); none is an error saying what to write |
| Android | props and events only: the Kotlin view and its base are copied into `src/main/kotlin/app-views`; a spec with commands fails the build (`native-link.ts:330-333`) |
| Windows | refused: `the Windows host cannot register app-declared views` (`native-views.ts:2025`) |
| Web | nothing to register: the component imports `../<Name>.web.js` |
| Host runtime | missing: the Swift base imports `BakeNativeNativeViews` and the Kotlin base `com.bakenative.views.BakeNativeNativeView` and kolibri; no source under `native/` provides them ([bindings.md](bindings.md)) |

Generated files come from the spec on every build, so they are never stale in the registration package.

### Tests around the build

| Test | Today |
|---|---|
| `tools/check-targets.ts` `FAILS_ON` | empty: no example must fail a target for `view-video` any more (`check-targets.ts:48-50`) |
| `tests/fail-closed/apps/view-video-*` | android, ios, mac, windows and web-branch fixtures, each now expecting no finding |
| Schema drift | `bake native types` reads views (schema version 2, `{ name, signature }`) from a host's `native-modules.json`; no host source writes that file today |
| `<video>` end to end | `examples/video` on web (`tests/e2e/video/web.test.ts`), and inside `examples/ios-brownfield` and `examples/android-brownfield` (`tests/e2e/video/ios.ts`, `tests/e2e/android-brownfield/video.e2e.ts`): metadata, `play()` and `pause()`, `currentTime`, `ended`; the 250 ms `timeupdate` cadence on iOS and Android only |
| `examples/native-view` | the Swatch view: props `color` and `side`, event `onPaint`, command `flash`, `@size 64 64 reports` |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Apple and Android registration of an app view | `pnpm exec vitest run packages/core/native-link.test.ts -t "view"` | `5 passed` | ✅ 2026-12-12 |
| E2 | Catalog, used views, issues and `requires.views` | `pnpm exec vitest run packages/core/native-views.test.ts -t "catalog"` | `1 passed` | ✅ 2026-12-12 |
| E3 | A changed spec refuses the update | `tests/compat/cases.json:146-148` | reason `view \`Video\`: its spec changed` | ✅ 2026-12-12, read |
| E4 | The macOS leg of the example has its host app | `git ls-files examples/mac` | at least one file | ❌ 2026-12-12: no output; `tests/e2e/native-view/build.ts:20-29` copies it |
| E5 | The AAR consumer's host API exists | `git grep -n -e "class BakeNativeView" -- native` | a Kotlin class with a `views` registry | ❌ 2026-12-12: no output; `MainActivity.kt:16` calls `view.views.registerAll` |
| E6 | The generated bases' host modules exist | `git grep -n -e "module BakeNativeNativeViews" -e "name: \"BakeNativeNativeViews\"" -e "package com.bakenative.views$" -- native Package.swift` | at least one hit | ❌ 2026-12-12: no output |

## Risks

| Risk | Signal | Response |
|---|---|---|
| The example and AAR tests cannot build against today's hosts | E4 and E5 stay ❌ | port them to `BakeNativeCustomViewRegistry`, or restore the host API |
| `views.Video.build` points at removed sources | an Apple `--embed-runtime` build that renders `<video>` cannot find `native/views/video` | point the unit at the `native/uikit` player or drop it |
