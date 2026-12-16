# Global API Support Matrix (RN vs BakeNative)

> **TL;DR** `pnpm globals:audit` probes live BakeNative Hermes against the saved RN 0.88.1 snapshot (`--refresh-rn` re-probes RN on iOS). It separates Hermes built-ins (65) from BakeNative JSI/JS partial implementations (30) across RN 120 vs BakeNative 95 standard globals.

Status: Accepted · Owner: gronxb · Date: 2026-12-16 · Type: reference

## Problem

React Native and BakeNative both run on Hermes, yet their `globalThis` surfaces expose different Web and JS APIs.
Presence on `globalThis` also hides whether an API is a Hermes built-in or a partial BakeNative JSI/JS implementation.
We need a mechanical script that tracks provenance, partial-spec limits, and fillable gaps in sync.

## Decision

We run `node tools/globals-audit.ts` (`pnpm globals:audit`) to probe Hermes and regenerate three synced outputs.
Full arrays and per-API `implementations` caveats live in [support-list.json](../../tools/globals-audit/support-list.json) and [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).

### Standard Global Comparison (Framework Internals Excluded)

| Domain | RN 0.88.1 | BakeNative (Origin) | Only in RN (Gap) | Only in BakeNative |
| --- | --- | --- | --- | --- |
| ECMAScript (262/402) | 59 | 60 (Hermes; Intl partial) | — | `Float16Array` |
| Timers & Scheduling | 11 | 7 (1 Hermes, 6 JSI) | `cancelIdleCallback`, `clearImmediate`, `requestIdleCallback`, `setImmediate` | — |
| Encoding & URL | 6 | 6 (4 Hermes, 2 JSI) | — | — |
| Network & Files | 12 | 11 (2 JSI, 1 JSI+JS, 8 JS) | `XMLHttpRequest` | — |
| Error, Crypto & Worker | 0 | 3 (3 JSI) | — | `DOMException`, `Worker`, `crypto` |
| Events | 3 | 0 | `CustomEvent`, `Event`, `EventTarget` | — |
| Console & Performance | 13 | 2 (2 JSI) | `EventCounts`, `Performance`, `PerformanceEntry`, `PerformanceEventTiming`, `PerformanceLongTaskTiming`, +6 | — |
| Dialogs, Viewport & Style | 1 | 6 (6 JS) | — | `CloseWatcher`, `confirm`, `getComputedStyle`, `prompt`, `visualViewport` |
| Global Aliases & Env | 4 | 0 | `navigator`, `process`, `self`, `window` | — |
| DOM & Geometry | 11 | 0 | `CharacterData`, `DOMRect`, `DOMRectList`, `DOMRectReadOnly`, `Document`, +6 | — |

BakeNative separates 65 Hermes built-ins from 30 custom implementations (15 `bake-jsi`, 1 `bake-jsi+js`, 14 `bake-js`), all marked `partial` spec coverage (31 total incl. `Intl`).
Counts exclude 2 `canvas-only` globals (`navigator`, `self`), kept under `canvasOnly` and flagged as drifts.

### Key Global Object Member Differences

| Object | RN 0.88.1 | BakeNative | Only in RN (Gap) | Only in BakeNative |
| --- | --- | --- | --- | --- |
| `console` | 17 | 4 | `assert`, `count`, `countReset`, `createTask`, `debug`, +8 | — |
| `performance` | 11 | 1 | `clearMarks`, `clearMeasures`, `eventCounts`, `getEntries`, `getEntriesByName`, +5 | — |
| `Intl` | 4 | 4 | — | — |
| `crypto` | 0 | 2 | — | `getRandomValues`, `randomUUID` |

Detected runtime-to-spec drifts (4): `console.debug` (declared-console-missing-at-runtime), `Float16Array` (ecmascript-classified-as-internal), `navigator` (unsupported-global-leaked-at-runtime), `self` (unsupported-global-leaked-at-runtime).
Across standard Web APIs, 27 match, 34 exist only in RN, and 8 exist only in BakeNative (13 globals, 19 members planned).

Follow these steps to fill items one by one:

1. Track items in [decisions.json](../../tools/globals-audit/decisions.json) (`--no-probe` for decisions-only edits) and record provider/spec caveats in [implementations.ts](../../tools/globals-audit/implementations.ts).
2. Implement the API in `native/jsi/bake_jsi.cpp` or `packages/core/src/`, register it in `packages/core/src/native-support.json`, and run `pnpm support-list`.
3. After C++ JSI edits, rebuild `bake_gpui_check` (`cargo build --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --bin bake_gpui_check`), then run `pnpm globals:audit` (or `-- --verify` to refresh `Seen` dates).
4. When React Native upgrades, refresh the baseline on iOS Simulator with `pnpm globals:audit -- --refresh-rn --rn-root RN_DIR --rn-app BUNDLE_ID`.

## Expected result

| # | Check | How | Expect | Seen |
| --- | --- | --- | --- | --- |
| E1 | JSON, checklist, and this doc match current snapshots | `node tools/globals-audit.ts --check` | exit 0, prints `up to date` | ✅ 2026-12-16 |
| E2 | Classification, provenance, drift, and formatter unit tests pass | `pnpm exec vitest run tools/globals-audit.test.ts` | 10 passed, 0 failed | ✅ 2026-12-16 |
| E3 | Offline JSON stdout has `rn`, `bakeNative.webStandardByProvider`, and `implementations` | `node tools/globals-audit.ts --no-probe --stdout` | valid JSON with rn.webStandard (61), bakeNative.webStandard (35), and 31 implementation entries | ✅ 2026-12-16 |
| E4 | This page passes the one-page doc gate | `node tools/doc-page.ts docs/design/globals-support.md` | exit 0, prints `passes` | ✅ 2026-12-16 |
| E5 | Live BakeNative Hermes probe succeeds end-to-end | `node tools/globals-audit.ts --stdout` | exit 0, valid JSON with live bakeNative.webStandard (35) and hermesVersion | ✅ 2026-12-16 |
| E6 | Strict drift check flags real runtime-to-spec mismatches | `node tools/globals-audit.ts --no-probe --stdout --strict-drift` | exit 1, reports 4 drift(s) | ✅ 2026-12-16 |

## Not doing

- Listing all 163 RN and 140 BakeNative keys or full spec caveats inline: keep them in [support-list.json](../../tools/globals-audit/support-list.json) and [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).
- Treating custom JSI/JS globals as `full` spec conformance without proof: custom implementations default to `partial` until verified.

## Risks

| Risk | Signal | Response |
| --- | --- | --- |
| Custom JSI/JS global added without spec caveats | `custom-global-missing-spec-metadata` drift (`--strict-drift` exits 1) | Add `provider`, `specCoverage`, `sources`, and `specNotes` in `implementations.ts` |
| New global lands without updating `decisions.json` | `checklist.unclassifiedGlobals` / `checklist.unclassifiedMembers` non-empty (`summary.webUnclassified > 0`) or `planned-already-live` drift | Update `decisions.json` and re-run `pnpm globals:audit` |
| Runtime and `native-support.json` drift apart | Drifts > 0 (`--strict-drift` exits 1) | Implement missing runtime binding or update `native-support.json` |
