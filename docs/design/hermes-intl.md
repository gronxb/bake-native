# Intl on Android and Windows Hermes

> **TL;DR** Windows Hermes gets Intl from our backend over `icu.dll`; iOS and macOS keep Hermes' Foundation backend. Android builds the same backend but lost its ICU provider in 297b3a75d, so its formatters throw. `bake build` allows the same four Intl members on all four targets.

Status: Done on Windows; Android provider removed · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

Hermes' CMake builds its Intl backend only for Apple (Foundation) or for Android with fbjni; any other platform stops with `FATAL_ERROR`.
So Android and Windows Hermes had no Intl, and apps could not format dates, numbers or sort by locale there.
Apps need the strings Chromium gives for the same locale and options.

## Decision

We build Hermes with `HERMES_ENABLE_INTL=ON` on Android and Windows and plug in our own backend, under these rules. Android meets the first, second and fourth only once a provider returns (Risks).

| Rule | Source |
|---|---|
| `Intl.DateTimeFormat`, `Intl.NumberFormat` (with `formatToParts`), `Intl.Collator`, `Intl.getCanonicalLocales`, `toLocale*String` and `localeCompare` behave as on iOS | Hermes' `lib/VM/JSLib/Intl.cpp`; Windows today, Android not yet |
| Strings equal Chromium's for the same locale and options, apart from the ICU data version | `tests/e2e/intl-format/format.e2e.ts` |
| No Static Hermes, no native code generated from the app; Hermes pin, VM, compiler and bytecode (HBC v100) unchanged, so `hermesc` and every `.hbc` stay the same | `hermes-cmake.ts` edits one CMake file; `packages/core/compat.json` `"bytecode": 100` |
| No ICU data in the app: Windows uses the system's `icu.dll` (Windows 10 1903+); Android's provider is to use `android.icu` (API 24+) | `bake_intl_windows.cpp:1-6`; `android.sh` `-DANDROID_PLATFORM=android-24` |
| No fbjni and no hand-written JNI on Android | the removed provider crossed JNI only through bake-abi-gen bindings; bake-abi-gen is gone too, so whether the rule binds a new provider is open |
| A baked first screen stays deterministic per locale | [first-screens.md](hermes-intl/first-screens.md) |

**Surface.** Hermes defines `Collator`, `DateTimeFormat`, `NumberFormat` and `getCanonicalLocales`, on every target.
It has no `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `DisplayNames`, `Segmenter`, `Locale`, `DurationFormat` or `supportedValuesOf`; iOS never had them either.

`packages/core/src/intl.ts` holds the allowlist (`HERMES_INTL`) and the targets (`HERMES_TARGETS`: ios, mac, android, windows).

**Lint.** `bake build` rejects every other `Intl` member on those targets with error `intl-unsupported`, naming an alternative from `INTL_INSTEAD`.
Feature detection (`typeof Intl.PluralRules`, `'Segmenter' in Intl`) is allowed, so a library with a fallback still builds.

The web has the browser's whole Intl and is not checked.

**Layers.** The ECMA-402 work (locale and option resolution, date and number skeletons, `formatToParts` parts) runs once in C++, shared by both platforms.
A provider only answers ICU questions, which keeps platform code small and behaviour the same.

```text
Hermes Intl.cpp ── hermes::platform_intl (Collator, DateTimeFormat, NumberFormat, toLocale*)
      │
tools/build-hermes/intl/PlatformIntlBake.cpp   ECMA-402 in C++, ported from Hermes' PlatformIntlApple.mm
      │  bake_intl_provider: eight calls over byte messages (hermes-intl/provider.md)
      ├── Windows  bake_intl_windows.cpp → icu.dll; built into hermesvm.dll, the default provider
      └── Android  bake_intl_install (libbakehermes) → bake_hermes_intl_install (hermesvm)
                   nothing calls bake_intl_install today
```

| Target | Backend | Formats today |
|---|---|---|
| iOS, macOS | Hermes' Foundation backend (`plugin.swift:143`); `hermes-apple.ts` adds the locales without their script to its list, by an edit that the checkout has only while the VM is built | yes |
| Windows | `PlatformIntlBake.cpp` + `bake_intl_windows.cpp` over `icu.dll` | yes, on Windows 10 1903+ |
| Android | `PlatformIntlBake.cpp`, waiting for a provider | no: `DateTimeFormat` and `NumberFormat` throw `RangeError` ([provider.md](hermes-intl/provider.md)) |
| Web | the browser | not checked |

The contract, the Hermes build and the no-provider fallbacks are in [provider.md](hermes-intl/provider.md).

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Allowlist, targets and diagnostic text | `pnpm exec vitest run packages/core/intl-lint.test.ts` | `5 passed` | ✅ 2026-12-12 |
| E2 | The lint runs only for Hermes targets | `packages/core/src/build-bundle.ts:581` | `HERMES_TARGETS.has(target) ? intlLint(opts.root, target) : null` | ✅ 2026-12-12 |
| E3 | Android and Windows Hermes build our backend | `git grep -n HERMES_INTL_BACKEND_SOURCES -- tools/build-hermes/android.sh tools/build-hermes/windows.ps1` | `android.sh:123`, `windows.ps1:137` | ✅ 2026-12-12 |
| E4 | No Android code installs a provider | `git grep -n bake_intl_install -- native ':!native/hermes'` | no output, exit 1 | ✅ 2026-12-12 |
| E5 | An unsupported member fails the build at its line | `tests/fail-closed/fail-closed.test.ts:257` | `src/App.tsrx` line 5 column 24; message starts "`Intl.PluralRules` is not supported on ios" | ⏳ the suite runs cargo builds |
| E6 | Every host shows Chromium's strings | `tests/e2e/scenarios/intl-format/` with `pnpm e2e:<platform>` | all rows equal `EXPECTED` on web, ios and windows; android fails until a provider returns | ⏳ needs built apps and devices |

## Not doing

- `PluralRules`, `RelativeTimeFormat` and the other missing members: the lint names an app-side alternative instead.
- ICU data in the app bundle: both platforms already ship ICU.

## Risks

| Risk | Signal | Response |
|---|---|---|
| Android apps hit `RangeError` from `Intl.DateTimeFormat` / `NumberFormat` | E4 prints nothing; E6 fails on android | call `bake_intl_install` from the Android host (`bake-host-android`) before its first VM; the removed chain in `297b3a75d^` was `BakeNativeIntl.kt` → generated `BakeIntlJni.kt` + `intl_jni.rs` (bake-abi-gen, `intl.oschema`) → `bake-runtime/src/intl.rs`, all of which would need to return |
| A fresh Hermes build cannot find `bake_intl_abi.h` | `git ls-files native/rust/schema` is empty, yet both scripts add `native/rust/schema/generated/c` to the include path | restore it from `git show 297b3a75d^:native/rust/schema/generated/c/bake_intl_abi.h` before rebuilding Hermes |
| Hermes upstream moves its Intl CMake | `hermes-cmake.ts` exits 1: "has changed upstream" | update the inserted branch |
