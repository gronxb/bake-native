# Native hosts: what each host passes in and which first screen it opens

> **TL;DR** Every native host hands the core the user's languages and saved choice, then opens the resolved locale's first screen. Initial props follow the first commit. Today only the default locale has a first screen.

Status: Accepted, partly built · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

iOS, macOS, Android and Windows opened their locale's first screen by 2026-12-02 (`.changeset/first-screen-locales.md`, `.changeset/windows-app-locale.md`).
Commit 297b3a75d deleted the Rust resolver (`bake-document/src/locale.rs`), `bake-frame` and `bake-runtime`.
Until 2026-12-23 no host set `__bakeAppLocale`, so `locale()` on a device was `locales[0]`.

Part of [first-screen-locales.md](../first-screen-locales.md).

## Decision

We will keep every rule in the core or the bundle; a host adds only the platform glue below.

| Step | iOS, macOS | Android | Windows |
|---|---|---|---|
| 1 Embedding app | `BakeNativeRootView.language`; macOS `DesktopAppConfig.language` | `BakeNativeRootView.language` | `DesktopAppConfig.language` |
| 1 Languages | `Locale.preferredLanguages`, with the app's own language | the list of the root's context where the embedding app changed it, else `LocaleList.getDefault()`, with the per-app language | `GetUserPreferredUILanguages` |
| 1 Saved choice (`__bakeSetLocale`, `''` clears) | app defaults `BakeNativeAppLocale.<app>`; macOS as Windows | SharedPreferences `bakenative.locale`, the same key | a file in the app's data folder |
| 2 First screen | open `manifest.frames[locale].file`; the prewarm opens the same file | same | same |
| 3 Direction | set on the document from the app locale before the bundle runs, never from the device | same | same |
| 4 Initial props | `BakeNativeRootView.initialProps` | `BakeNativeRootView.initialPropsJson: String?` (a JSON object) | none yet |

| Rule | Detail |
|---|---|
| When | the saved choice once per process; the system's languages when a root opens; an open root keeps its language |
| Language source | `bake_resolve_screen` returns the screen, its file, the language and the direction together (`bake-core/src/locale.rs`); no host has a rule of its own; Android passes the lists through generated ABI glue, no hand-written JNI |
| No file for the locale | no first screen, a JS mount; never another language's screen |
| Props | the host sets `__bakeInitialProps` before the bundle evaluates; `host-runtime.js` renders `{}` first and the props after the first commit, or the props first for `bake: false` |
| Frame cache | none in this repository; one that returns must key by the OS locale, the app locale and the props' JSON, and store only the first commit |
| Debug | a first commit that differs from the first screen is `first-screen-mismatch`, shown as the error overlay shows other errors |
| Tests | `tests/locale/cases.json` (`resolve`, `saved`) through the host's path |

The e2e gates set the app's own language, never the device's.
Android uses `cmd locale set-app-locales` (`tests/e2e/locales/android.e2e.ts:13`).
Windows has no locale gate now: its test was removed in ee5ec49de.

Order of work, with what holds today:

1. `locales`, the resolver, `locale()` / `dir()` / `setLocale()` on every host: built.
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
| E3 | A native host hands in the app locale | `cargo test -p bake-host-gpui locale` | every test passes | ✅ 2026-12-23, on Windows |
| E4 | Android and Windows locale gates | `locales/android.e2e.ts`, `locales/windows.e2e.ts` | adopted, `first_commit_shift` 0, setLocale relaunch in Korean | ❌ 2026-12-12: blocked; only the default locale is baked, the Android test host emits no `first_commit_shift`, and `windows.e2e.ts` checks no shift yet |
