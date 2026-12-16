# Native hosts: what each host passes in and which first screen it opens

> **TL;DR** Every native host hands the core the user's languages and saved choice, then opens the resolved locale's first screen. Initial props follow the first commit. Today only the props part is in this repository.

Status: Accepted, to rebuild · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

iOS, macOS, Android and Windows opened their locale's first screen by 2026-12-02 (`.changeset/first-screen-locales.md`, `.changeset/windows-app-locale.md`).
Commit 297b3a75d deleted the Rust resolver (`bake-document/src/locale.rs`), `bake-frame` and `bake-runtime`.
No host in this repository sets `__bakeAppLocale` now, so `locale()` on a device is `locales[0]`.

Part of [first-screen-locales.md](../first-screen-locales.md).

## Decision

We will keep every rule in the core or the bundle; a host adds only the platform glue below.

| Step | iOS, macOS | Android | Windows |
|---|---|---|---|
| 1 Languages | `Locale.preferredLanguages`, with the app's own language | `LocaleList.getDefault()`, with the per-app language | `GetUserPreferredUILanguages` |
| 1 Saved choice (`__bakeSetLocale`, `''` clears) | app defaults `BakeNativeAppLocale` | SharedPreferences `BakeNativeAppLocale` | app settings: `ApplicationData.LocalSettings` or a file in the app's data folder |
| 2 First screen | open `manifest.frames[locale].file`; the prewarm opens the same file | same | same |
| 3 Direction | set `<html dir>` from the app locale when the document is made, before any layout, so no restyle | same | stays LTR until `core-rtl` covers it |
| 4 Initial props | `BakeNativeRootView.initialProps` | `BakeNativeRootView.initialPropsJson: String?` (a JSON object) | none yet |

| Rule | Detail |
|---|---|
| Once per process | the host reads the languages once, before any document is made; every root, prewarm and frame choice of one launch agree |
| Language source | the host resolves with the shared rules (`resolveWithSaved`, `packages/core/locale.js:56`; `tests/locale/cases.json`); the Rust resolver went in 297b3a75d, and whether it returns to bake-core is open; Android passes the lists through generated ABI glue, no hand-written JNI |
| No file for the locale | no first screen, a JS mount; never another language's screen |
| Props | the host sets `__bakeInitialProps` before the bundle evaluates; `host-runtime.js` renders `{}` first and the props after the first commit, or the props first for `bake: false` |
| Frame cache | none in this repository; one that returns must key by the OS locale, the app locale and the props' JSON, and store only the first commit |
| Debug | a first commit that differs from the first screen is `first-screen-mismatch`, shown as the error overlay shows other errors |
| Tests | `tests/locale/cases.json` (`resolve`, `saved`) through the host's path |

The e2e gates set the app's own language, never the device's.
Android uses `cmd locale set-app-locales` (`tests/e2e/locales/android.e2e.ts:13`).
Windows has no locale gate now: its test was removed in ee5ec49de.

Order of work, with what holds today:

1. `locales`, the resolver, `locale()` / `dir()`, Apple wiring: the config and the JS resolver remain; native wiring is gone.
2. A bake per locale, `frames`, host selection, the locale gate: only `frame.baked` is baked today.
3. Refusals with source positions, root props after the first commit, examples on parameter defaults: built; the mismatch error has no producer.
4. `firstCommitShift` and `settleShift`, the build report, the shift gate on every target: iOS debug `firstCommitShift` only.
5. After `core-rtl`: `ar` in the gates, the RTL refusal goes. Android has left the list; Windows remains.

Android and Windows host work goes to their host lanes, HN (Android) and HV (Windows), with stages 3 and 4.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Android roots take initial props and install them before the bundle runs | `native/android/kotlin-public-api.txt:276`, `BakeNativeRootView.kt:1557-1561` | `initialPropsJson: String?`, `nativeEvalScript(handle, "globalThis.__bakeInitialProps = $props;", …)` | ✅ 2026-12-12 |
| E2 | iOS roots take initial props | `native/swift-public-api.txt:75` | `BakeNativeRootView.initialProps` | ✅ 2026-12-12 |
| E3 | A native host hands in the app locale | `git grep -n "__bakeAppLocale\|__bakeSetLocale" -- native examples` | a match per host | ❌ 2026-12-12: no match |
| E4 | Android and Windows locale gates | `locales/android.e2e.ts`, `locales/windows.e2e.ts` | adopted, `first_commit_shift` 0, setLocale relaunch in Korean | ❌ 2026-12-12: blocked; no host hands in the locale (E3), the Android test host emits no `first_commit_shift`, and `windows.e2e.ts` checks no shift yet |
