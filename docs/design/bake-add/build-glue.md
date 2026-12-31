# bake add: generated registration and the fail-closed build

> **TL;DR** Every build copies the app's module sources into a generated unit per target and writes their registration; host projects never change. Its host runtime was removed in `297b3a75d`. The build stops with `app-module` or `module-<name>` errors before it links a broken module.

Status: Accepted · Owner: gronxb · Date: 2026-12-12 · Type: reference

Part of [bake-add.md](../bake-add.md). Code: `packages/core/src/native-link.ts`, `src/build.ts`, `src/build-checks.ts` `moduleSupport`, `src/registry.ts` `verifyModules`.

## Problem

Modules in `native/` are plain source files that an app edits, adds and deletes.
Hand-written registration tables drift from those files, and a broken lock or a leftover conflict would ship.

## Decision

On every build (`bake build`, `bake native link`), the module sources go into `.bake/native/<target>`, from the target bundle's manifest.
A required call needs an implementation for that target; a call guarded by `hasNative('<Module>')` may fall back. Copies no longer used are deleted.

| Family | What the build writes |
|---|---|
| Android | `src/main/kotlin/app/<name>/*.kt` in the `:bakenative-app-modules` Gradle module; `BakeNativeAppModules.modules(context)` adds `<package>.<Module>Module(context)`, passing `context` when the constructor takes one |
| Windows | `app/<name>/<file>.rs` as `#[path] mod app_<name>` of the `bakenative-app-modules` crate, one Rust file per module; `modules()` wraps `<Module>Module::default()` in its generated `<snake>_spec` glue, for the host to `register_arc` |
| iOS / macOS | `Sources/BakeNativeAppModules/App/<name>/*.swift` (`.ios.swift` only on iOS, `.mac.swift` only on macOS, no tests); `BakeNativeAppModules.entries` adds `.module { <Module>Module() }` |
| web | the web entry imports `native/<name>/*.web.ts`; each calls `registerWebModule`, behind its `<Name>Spec.js` argument checks |

An app module with a first-party name (`Clipboard`) replaces the host's own module of that name.
The host projects do not change: `bake create`'s Android app already includes `.bake/native/android`.
SwiftPM, Gradle and Cargo see the copies as sources of the generated unit; the app's own build files name no module.

Implementations conform to the contract generated from the spec ([native-module-specs.md](../native-module-specs.md)).
`registry/modules/clipboard/Clipboard.kt` is `class ClipboardModule(...) : ClipboardSpec()`. `bake add`, the lock and the merge only look at files.

The generated code names `BakeNativeModuleProvider` and `BakeNativeModuleEntry` (Swift), `BakeNativeModule` (Kotlin) and `bake_runtime::modules` (Rust).
No file in the repo defines them: they went with the v1 engine in `297b3a75d`, as [native-module-specs.md](../native-module-specs.md) records.

### Fail closed

Before every build, web included, the build stops with `app-module` at `bake-modules.json` when:

- `bake-modules.json` does not parse, has an unknown format, or names a path outside the module folder;
- a locked module's folder or one of its locked files was deleted (it suggests `bake add <name> --overwrite` or `bake remove <name>`);
- a module file still has `bake upgrade` conflict markers;
- the spec was renamed away from the name the lock recorded, or two modules declare one spec name.

It warns when a locked spec was edited: the glue follows the app's spec, so every implementation must match it.
A bundle that calls `native.<Module>` without an implementation for its target fails with `module-<name>`, at the call.

### Writing a module

1. `bake native new BatteryLevel` writes `native/battery-level/`: the spec and, from `templates/module/`, an implementation and tests per `bake.config.ts` target. `--spec` is accepted and is the default.
2. Write the spec first: names, JSON-like types, sync or async, error codes.
3. Write each implementation to match it; the next build generates the registration.
4. Write tests; `bake check` fails closed for any called target without an implementation.
5. To publish, move the folder to `registry/modules/<name>/`, add `module.json`, and run `bake registry build`.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Registration per host, and stale copies dropped | `pnpm exec vitest run packages/core/bake-add.test.ts -t registration` | `2 passed`, 32 skipped | ✅ 2026-12-12 |
| E2 | Deleted module, deleted file, broken lock, markers, renamed and edited spec | `pnpm exec vitest run packages/core/bake-add.test.ts -t "the build"` | `3 passed`, 31 skipped | ✅ 2026-12-12 |
| E3 | `module-<name>` is reported at the call | `packages/core/src/build-checks.ts:331-335` | `file: call.file, line: call.line`, `` id: `module-${m.name}` `` | ✅ 2026-12-12 |
| E4 | `--spec` is the default | `packages/core/cli/native.ts:136-137` | `every module is spec-first now`, `withDefault(flag('--spec'` | ✅ 2026-12-12 |
| E5 | The registry modules' Swift tests | `node tools/registry-module-tests.ts` (macOS), `--target ios --device <udid>` | `swift test` / `xcodebuild test` pass | ⏳ needs a Mac and a simulator |
| E6 | The host runtime the registration targets is absent | `git grep -n -E "protocol BakeNativeModuleProvider\|(struct\|enum) BakeNativeModuleEntry\|trait NativeModule\|interface BakeNativeModule\|class BakeNativeModule" -- "*.swift" "*.kt" "*.rs"` | no match, exit 1 | ✅ 2026-12-12 |
