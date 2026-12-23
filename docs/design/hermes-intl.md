# Intl on Android and Windows Hermes

> **TL;DR** Windows Hermes gets Intl from our backend over `icu.dll`; iOS and macOS keep Hermes' Foundation backend. Android uses it over `android.icu`; below API 37 some number options are wrong (#667). `bake build` allows the same four Intl members on all four targets.

Status: Done on Windows and Android · Owner: gronxb · Date: 2026-12-23 · Type: reference

## Problem

Hermes' CMake builds its Intl backend only for Apple (Foundation) or for Android with fbjni; any other platform stops with `FATAL_ERROR`.
So Android and Windows Hermes had no Intl, and apps could not format dates, numbers or sort by locale there.
Apps need the strings Chromium gives for the same locale and options.

## Decision

We build Hermes with `HERMES_ENABLE_INTL=ON` on Android and Windows and plug in our own backend, under these rules.

| Rule | Source |
|---|---|
| `Intl.DateTimeFormat`, `Intl.NumberFormat` (with `formatToParts`), `Intl.Collator`, `Intl.getCanonicalLocales`, `toLocale*String` and `localeCompare` behave as on iOS | Hermes' `lib/VM/JSLib/Intl.cpp`; both run it |
| Strings equal Chromium's for the same locale and options, apart from the ICU data version | `tests/e2e/intl-format/format.e2e.ts` |
| No Static Hermes, no native code generated from the app; Hermes pin, VM, compiler and bytecode (HBC v100) unchanged, so `hermesc` and every `.hbc` stay the same | `hermes-cmake.ts` edits one CMake file; `packages/core/compat.json` `"bytecode": 100` |
| No ICU data in the app: Windows uses the system's `icu.dll` (Windows 10 1903+); Android uses `android.icu` | `bake_intl_windows.cpp:1-6`; `BakeNativeIntl.kt` |
| No fbjni on Android | the provider crosses JNI with the `jni` crate: `bake-host-android/src/intl.rs` |
| A baked first screen stays deterministic per locale | [first-screens.md](hermes-intl/first-screens.md) |

**Surface.** Hermes defines `Collator`, `DateTimeFormat`, `NumberFormat` and `getCanonicalLocales`, on every target.
It has no `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `DisplayNames`, `Segmenter`, `Locale`, `DurationFormat` or `supportedValuesOf`; iOS never had them either.

`packages/compiler/src/intl.ts` holds the allowlist (`HERMES_INTL`) and the targets (`HERMES_TARGETS`: ios, mac, android, windows).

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
      └── Android  bake-host-android/src/intl.rs → BakeNativeIntl.kt → android.icu; installed before the first VM
```

| Target | Backend | Formats today |
|---|---|---|
| iOS, macOS | Hermes' Foundation backend (`plugin.swift:134`) | yes |
| Windows | `PlatformIntlBake.cpp` + `bake_intl_windows.cpp` over `icu.dll` | yes, on Windows 10 1903+ |
| Android | `PlatformIntlBake.cpp` over `android.icu` (`BakeNativeIntl.kt`) | yes. Below API 37 an older number formatter ignores some options, without an error (#667) |
| Web | the browser | not checked |

The contract, the Hermes build and the no-provider fallbacks are in [provider.md](hermes-intl/provider.md).

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Allowlist, targets and diagnostic text | `pnpm exec vitest run packages/cli/test/intl-lint.test.ts` | `5 passed` | ✅ 2026-12-12 |
| E2 | The lint runs only for Hermes targets | `packages/cli/src/build-checks.ts:68` | `if (!HERMES_TARGETS.has(target)) return [];` | ✅ 2026-12-23 |
| E3 | Android and Windows Hermes build our backend | `git grep -n HERMES_INTL_BACKEND_SOURCES -- tools/build-hermes/android.sh tools/build-hermes/windows.ps1` | `android.sh:122`, `windows.ps1:137` | ✅ 2026-12-12 |
| E4 | The Android host installs its provider | `git grep -n intl::install -- native/rust` | `host_jni/methods.rs:21` | ✅ 2026-12-23 |
| E5 | An unsupported member fails the build at its line | `tests/fail-closed/fail-closed.test.ts:257` | `src/App.tsrx` line 5 column 24; message starts "`Intl.PluralRules` is not supported on ios" | ⏳ the suite runs cargo builds |
| E6 | Every host shows Chromium's strings | `tests/e2e/scenarios/intl-format/` with `pnpm e2e:<platform>` | all rows equal `EXPECTED` on every target | ⏳ needs built apps and devices |

## Not doing

- `PluralRules`, `RelativeTimeFormat` and the other missing members: the lint names an app-side alternative instead.
- ICU data in the app bundle: both platforms already ship ICU.

## Risks

| Risk | Signal | Response |
|---|---|---|
| Below API 37, `Intl.NumberFormat` drops some options without an error | `notation: 'compact'` with KRW gives `1235만`, not `₩1235만`, on API 34 | #667 |
| Hermes upstream moves its Intl CMake | `hermes-cmake.ts` exits 1: "has changed upstream" | update the inserted branch |
