# Where native module files live and what the build makes

> **TL;DR** A module is a folder, `native/<name>/`: one spec and an implementation file per platform it supports. `bake build` generates the contracts of the modules a bundle calls into `.bake/native/<target>/`, and fails closed on a call with no implementation.

Status: Accepted · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

Generated glue must never be copied into an app or edited, or it drifts from the spec.
A bundle that calls a module its target cannot run must fail at build time, naming the call.
Part of [Native module specs](../native-module-specs.md); `bake add`, `bake diff`, `bake upgrade` and the lock are in [bake-add.md](../bake-add.md).

No host runtime runs these contracts today; the main page says what hosts run instead.

## Decision

| Where | Holds |
|---|---|
| `registry/modules/<name>/` | a registry module: the spec, its implementations, `module.json` |
| `native/<name>/` in an app | the same files, recorded in `bake-modules.json` when they came from a registry |
| `native/specs/` | the framework's Platform, Storage and BakeDialogs specs |

Implementation files are named by suffix: `.ios.swift`, `.mac.swift`, `.swift` (both), `.kt`, `.rs` (Windows), `.web.ts`.
**The platforms a module supports are the ones it has an implementation file for.**

`bake build` (through `bake native link`) reads every `native/<name>/<Module>.native.ts`.
For each target it generates the contracts of the modules the bundle calls and copies their implementation files next to them.
A module the bundles call without a spec is a build error that names `bake native new`.

| Host | Generated into `.bake/native/<target>/` |
|---|---|
| iOS, macOS | `BakeNativeBundleModules.swift` (the app target compiles it) and the `BakeNativeAppModules` package with `Sources/BakeNativeAppModules/Specs/<Name>Spec.swift` |
| Android | the generated Gradle module: `BakeNativeBundleModules.kt` and `<Name>Spec.kt` |
| Windows | the `bakenative-app-modules` crate: `bundle_modules.rs` and `<snake>_spec.rs` |
| Web | `<Name>Spec.js`, the argument checks (`.bake/native/web/`) |

| Module files for the target | Called unguarded | Result |
|---|---|---|
| an implementation | yes, or not at all | linked: copied, its contract generated, registered; an update can call it later |
| none, other targets have one | yes | build error `module-<name>` at the call, naming the fixes |
| none, other targets have one | only in a branch on `import.meta.env.BAKE_TARGET` for another target | removed from this bundle |
| none, other targets have one | only behind `hasNative` | no error; the module is not linked |
| none at all, not from a registry | yes | the host implements it: a required parameter of `root(...)` |

`compat.ts` treats these as always provided (`CORE_MODULES`): Platform, Storage, Haptics, BakeDialogs, HttpStream, Crypto, Keyboard.
The Android host registers all seven; the Windows host lacks Haptics, Crypto and Keyboard.

The old `@bake-native/octane/clipboard`, `/linking` and `/share` imports are build errors that point to `bake add`.
The framework's own Clipboard, Linking and Share stay the fallback for a bundle that calls one without its own copy.

| Command | Does |
|---|---|
| `bake native gen <spec...> [--out] [--check]` | generates one spec's files on its own (default: `generated/` next to it) |
| `bake native types` | reads `native/*/*.native.ts` and writes `src/native.d.ts` |
| `bake native new <Name> [--platform]` | writes the spec, an implementation of the generated contract per target and the test stubs; no host compiles those today, so implement with `registerModule` (main page) |
| `node tools/native-specs.ts [--check]` | regenerates the framework's checked-in glue and `tests/native-specs/Probe.schema.json`, the golden every host compared with; stale, its output folders are gone (main page, E3) |
| `bake package` | takes the signatures of a package's own modules from their specs |

Done: Platform, Storage, Haptics, Clipboard, Linking and Share have specs, as do the brownfield `OrderScreen` and `ActivityScreen` and norrow's `NorrowShare`.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Platforms come from file names | `packages/core/src/registry.ts:15-18` | the suffix table above | ✅ 2026-12-12 |
| E2 | Apple contracts go into `BakeNativeAppModules` | `packages/core/src/native-specs.ts:1793` | `Sources/BakeNativeAppModules/Specs/${sp.name}Spec.swift` | ✅ 2026-12-12 |
| E3 | A call with no implementation for the target fails at the call | `packages/core/src/build-checks.ts:331-336` | `id: module-${m.name}`, file and line of the call | ✅ 2026-12-12 |
| E4 | Old subpath imports point to `bake add` | `packages/core/src/build-bundle.ts:57-90` | `@bake-native/octane/clipboard`, `/linking`, `/share` and `bake add ${moved.name}` | ✅ 2026-12-12 |
| E5 | A called module without a spec names `bake native new` | `packages/core/src/native-specs.ts:1737` | `declare it in native/${kebab(n)}/${n}.native.ts (bake native new ${n})` | ✅ 2026-12-12 |
| E6 | The built-ins list | `packages/core/compat.ts:45` | `['Platform', 'Storage', 'Haptics', 'BakeDialogs', 'HttpStream', 'Crypto', 'Keyboard']` | ✅ 2026-12-12 |
