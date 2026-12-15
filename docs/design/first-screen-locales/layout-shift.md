# Layout shift: 0 px at adoption, the settle shift measured

> **TL;DR** The first commit on the device equals the baked first screen, so adoption moves nothing (0 px, a contract). The update that brings real values may move elements; it is measured and recorded, not failed.

Status: Accepted, partly built · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

Adoption claims each baked view by its kind, in order, and rewrites its text (`packages/core/signal/adoption.js`, `signal-driver.js:1341-1357`).
A kind that differs is made new in live order, and leftover baked views are removed. Other text, a date or a prop then reflows the screen: the main source of layout shift.

Part of [first-screen-locales.md](../first-screen-locales.md).

## Decision

We will hold the first commit to 0 px and record the settle shift per screen.

| Measure | Rule | Today |
|---|---|---|
| First screen to first commit | equal commits give equal rows, styles and text, laid out by the same core with the same fonts and environment | contract |
| Environment | the first layout gets the real viewport, insets, text scale, display scale, color scheme and locale before it runs; a test per host keeps it so | per host |
| `firstCommitShift` | the largest move of any element between the first screen and the adopted first commit, in px; a debug build reports non-zero as an error, e2e asserts 0 | iOS debug `BakeNativeMetrics.firstCommitShift` (`native/uikit/Sources/BakeNativeRootView.swift:1439`), written out by the iOS e2e app (`examples/ios-brownfield/App/ScreenViewController.swift:289`); the Android test host emits no `first_commit_shift`, and the macOS one (`Parity5Mac`) was removed in 3fa257d7c |
| `settleShift` | the largest move of any element between the adopted layout and the next commit, with the element; e2e records its size and never fails on it | no producer in this repo; `tests/e2e/first-screen/shift.e2e.ts:18` expects `settle_shift` |
| Build report | per bundle and locale: baked (yes, `bake: false`, or the value that failed it and its place) and the first screen's file | not built |

Apps keep the settle shift small with defaults of the right size: a placeholder line, a fixed box.
`shift.e2e.ts:18-21` fails when no settle shift is reported or it is 0: its fixture's update must move something.

| Gate | Fixture and config | Pass |
|---|---|---|
| Locale | `tests/first-screen-locales` (en, ko, ar); `pipeline.locales.config.ts` (web, macOS: host to rebuild, iOS), `locales/android.e2e.ts` (en, ko; no shift check yet); Windows has none since ee5ec49de | each language shows its strings and is adopted as is: no remount, no view made again, shift 0 |
| setLocale | same fixture: `setLocale('ko')`, relaunch with the app in English | the Korean first screen, adopted; clearing follows the app language again |
| Refusal | `tests/fail-closed/apps/first-screen-*` | `bake build` fails with file, line and value; the fixed versions bake |
| Shift | `tests/first-screen-shift`; `pipeline.first-screen.config.ts` (web, macOS: host to rebuild) | first screen held (`-BakeHydration manual`), every box equal; the settle shift recorded |

The web shift test adds a `PerformanceObserver('layout-shift')` that records nothing before the first update.
Boxes come from Playwright (web), agent-device (iOS, Android) and `bake inspect tree` (macOS, Windows), with the core's numbers as a second source.
Machines: web, iOS and macOS on the Mac (iOS on a watchdog turn); Android and Windows go to their host lanes, HN and HV.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | iOS measures the adoption move in debug builds | `native/uikit/Sources/BakeNativeRootView.swift:1437-1446` | `#if DEBUG` sets `metrics.firstCommitShift` | ✅ 2026-12-12 |
| E2 | Refusal fixtures | `tests/fail-closed/fail-closed.test.ts:236-290` | each fixture fails at its line | ⏳ the suite builds every fixture app |
| E3 | Locale gate on web, macOS, iOS | `node tests/e2e/locales/build.ts --target web,mac,ios`, then `BAKE_E2E_LOCALE=ko pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.locales.config.ts` with `E2E_IOS_DEVICE` set to a booted simulator | ko strings, adopted, `firstCommitShift` 0 | ❌ 2026-12-12: blocked; the build writes no `frame.ko.baked` (the test expects `app.ko.baked`), no host hands in the locale, and `--target mac` builds `tests/e2e/parity5/mac`, removed in 3fa257d7c |
| E4 | Shift gate | `pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-screen.config.ts` | `first_commit_shift` 0, `settle_shift` above 0 | ❌ 2026-12-12: blocked; the macOS host it launches (`Parity5Mac`) was removed in 3fa257d7c, and no host emits `settle_shift` |
